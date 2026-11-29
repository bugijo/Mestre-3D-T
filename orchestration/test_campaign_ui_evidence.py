import json
import tempfile
import unittest
from pathlib import Path

from orchestration.validator import Validator


MASTER_ACTIONS = {
    'campaign_created_in_ui', 'campaign_and_scene_prepared_in_ui',
    'npc_created_in_ui', 'enemy_created_and_linked_in_ui',
    'master_dnd5e_dice_roller_verified_in_ui',
    'lan_session_opened_in_ui', 'exploration_scene_presented_in_ui',
    'npc_interaction_presented_in_ui', 'combat_and_initiative_started_in_ui',
    'combat_turn_advanced_and_enemy_defeated_in_ui', 'rewards_granted_in_ui',
    'session_closed_in_ui',
}

ORDEM_MASTER_ACTIONS = MASTER_ACTIONS - {'master_dnd5e_dice_roller_verified_in_ui'} | {
    'master_ordem_dice_roller_verified_in_ui',
}


def valid_evidence():
    participants = [{'agent_id': 'master', 'role': 'master', 'synthetic': True,
                     'isolated_context': True}]
    events = []

    def event(agent_id, action, result='observed UI state'):
        events.append({'agent_id': agent_id, 'browser_context': f'isolated-{agent_id}',
                       'system': 'dnd5e', 'action': action, 'result': result,
                       'at': '2026-10-14T16:42:25.848Z', 'verified': True})

    for action in MASTER_ACTIONS:
        event('master', action)
    for index in range(1, 6):
        agent = f'player-{index}'
        participants.append({'agent_id': agent, 'role': 'player', 'synthetic': True,
                             'isolated_context': True})
        event(agent, 'joined_campaign_through_ui')
        event(agent, 'character_selected_and_session_resumed_in_ui')
        event(agent, 'dnd5e_ability_check_rolled_in_ui', 'ROLAR\n1d20 · 12\n12')
    return {'status': 'completed', 'evidence_type': 'synthetic_dnd5e_campaign_ui',
            'system': 'dnd5e', 'round': 1, 'transport': 'local-lan-server',
            'participants': participants, 'events': events, 'errors': [], 'blockers': [],
            'evaluation_status': 'not_evaluated', 'started_at': '2026-10-14T16:42:25.848Z',
            'finished_at': '2026-10-14T16:42:59.607Z',
            'safety': {'synthetic_data_only': True, 'local_only': True,
                       'paid_services': False, 'public_deploy': False, 'jev': False}}


class CampaignUiEvidenceContractTests(unittest.TestCase):
    def task(self):
        return {'kind': 'qa', 'system': 'dnd5e', 'round': 1,
                'acceptance': {'exit_code': 0, 'campaign_ui_evidence': [
                    {'path': 'campaign.json', 'minimum_events': 20,
                     'required_master_actions': sorted(MASTER_ACTIONS),
                     'required_player_actions': ['joined_campaign_through_ui',
                         'character_selected_and_session_resumed_in_ui',
                         'dnd5e_ability_check_rolled_in_ui']} ]}}

    def validate(self, payload):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            artifact = root / 'campaign.json'
            artifact.write_text(json.dumps(payload))
            return Validator().validate({'exit_code': 0, 'output_path': str(artifact)},
                                         self.task(), root)

    def test_complete_six_context_campaign_is_accepted_without_invented_scores(self):
        result = self.validate(valid_evidence())
        self.assertTrue(result['approved'], result['reason'])

    def test_campaign_missing_required_ui_action_is_rejected(self):
        payload = valid_evidence()
        payload['events'] = [event for event in payload['events']
                             if event['action'] != 'rewards_granted_in_ui']
        result = self.validate(payload)
        self.assertFalse(result['approved'])
        self.assertIn('rewards_granted_in_ui', result['reason'])

    def test_player_without_observed_d20_roll_is_rejected(self):
        payload = valid_evidence()
        payload['events'] = [event for event in payload['events']
                             if not (event['agent_id'] == 'player-3' and
                                     event['action'] == 'dnd5e_ability_check_rolled_in_ui')]
        result = self.validate(payload)
        self.assertFalse(result['approved'])
        self.assertIn('player-3', result['reason'])

    def test_claimed_evaluation_and_unsafe_execution_are_rejected(self):
        payload = valid_evidence()
        payload['evaluation_status'] = 'approved'
        payload['safety']['paid_services'] = True
        result = self.validate(payload)
        self.assertFalse(result['approved'])
        self.assertIn('evaluation_status', result['reason'])
        self.assertIn('safety', result['reason'])

    def test_persisted_dnd_campaign_artifact_passes_independent_contract(self):
        root = Path(__file__).resolve().parents[1]
        evidence_path = '.mission/evidence/dnd5e-campaign-round-1-ui.json'
        result = Validator().validate({'exit_code': 0, 'output_path': str(root / evidence_path)},
            {'kind': 'qa', 'system': 'dnd5e', 'round': 1,
             'acceptance': {'exit_code': 0, 'campaign_ui_evidence': [
                 {'path': evidence_path, 'minimum_events': 20,
                  'required_master_actions': sorted(MASTER_ACTIONS),
                  'required_player_actions': ['joined_campaign_through_ui',
                      'character_selected_and_session_resumed_in_ui',
                      'dnd5e_ability_check_rolled_in_ui']}]}}, root)
        self.assertTrue(result['approved'], result['reason'])

    def test_3det_campaign_contract_requires_3det_events_without_changing_dnd_contract(self):
        payload = valid_evidence()
        payload['evidence_type'] = 'synthetic_3det_victory_campaign_ui'
        payload['system'] = '3det-victory'
        for event in payload['events']:
            event['system'] = '3det-victory'
            if event['action'] == 'master_dnd5e_dice_roller_verified_in_ui':
                event['action'] = 'master_3det_dice_roller_verified_in_ui'
            if event['action'] == 'dnd5e_ability_check_rolled_in_ui':
                event['action'] = '3det_attribute_check_rolled_in_ui'
        task = {'kind': 'qa', 'system': '3det-victory', 'round': 1,
                'acceptance': {'exit_code': 0, 'campaign_ui_evidence': [
                    {'path': 'campaign.json', 'minimum_events': 20,
                     'required_master_actions': sorted(MASTER_ACTIONS - {'master_dnd5e_dice_roller_verified_in_ui'} | {'master_3det_dice_roller_verified_in_ui'}),
                     'required_player_actions': ['joined_campaign_through_ui', 'character_selected_and_session_resumed_in_ui', '3det_attribute_check_rolled_in_ui']} ]}}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); (root / 'campaign.json').write_text(json.dumps(payload))
            result = Validator().validate({'exit_code': 0, 'output_path': str(root / 'campaign.json')}, task, root)
        self.assertTrue(result['approved'], result['reason'])

    def test_persisted_3det_campaign_artifact_passes_independent_contract(self):
        root = Path(__file__).resolve().parents[1]
        evidence_path = '.mission/evidence/3det-victory-campaign-round-1-ui.json'
        master_actions = sorted(MASTER_ACTIONS - {'master_dnd5e_dice_roller_verified_in_ui'} |
                                {'master_3det_dice_roller_verified_in_ui'})
        result = Validator().validate({'exit_code': 0, 'output_path': str(root / evidence_path)},
            {'kind': 'qa', 'system': '3det-victory', 'round': 1,
             'acceptance': {'exit_code': 0, 'campaign_ui_evidence': [
                 {'path': evidence_path, 'minimum_events': 20,
                  'required_master_actions': master_actions,
                  'required_player_actions': ['joined_campaign_through_ui',
                      'character_selected_and_session_resumed_in_ui',
                      '3det_attribute_check_rolled_in_ui']}]}}, root)
        self.assertTrue(result['approved'], result['reason'])

    def test_persisted_ordem_campaign_artifact_passes_independent_contract(self):
        root = Path(__file__).resolve().parents[1]
        evidence_path = '.mission/evidence/ordem-compatible-campaign-round-1-ui.json'
        result = Validator().validate({'exit_code': 0, 'output_path': str(root / evidence_path)},
            {'kind': 'qa', 'system': 'ordem-compatible', 'round': 1,
             'acceptance': {'exit_code': 0, 'campaign_ui_evidence': [
                 {'path': evidence_path, 'minimum_events': 20,
                  'required_master_actions': sorted(ORDEM_MASTER_ACTIONS),
                  'required_player_actions': ['joined_campaign_through_ui',
                      'character_selected_and_session_resumed_in_ui',
                      'ordem_attribute_check_rolled_in_ui']}]}}, root)
        self.assertTrue(result['approved'], result['reason'])

    def test_ordem_campaign_contract_requires_ordem_events_without_changing_dnd_or_3det(self):
        payload = valid_evidence()
        payload['evidence_type'] = 'synthetic_ordem_compatible_campaign_ui'
        payload['system'] = 'ordem-compatible'
        for event in payload['events']:
            event['system'] = 'ordem-compatible'
            if event['action'] == 'master_dnd5e_dice_roller_verified_in_ui':
                event['action'] = 'master_ordem_dice_roller_verified_in_ui'
            if event['action'] == 'dnd5e_ability_check_rolled_in_ui':
                event['action'] = 'ordem_attribute_check_rolled_in_ui'
                event['result'] = 'ROLAR\n1d20kh1 · 12\n12'
        task = {'kind': 'qa', 'system': 'ordem-compatible', 'round': 1,
                'acceptance': {'exit_code': 0, 'campaign_ui_evidence': [
                    {'path': 'campaign.json', 'minimum_events': 20,
                     'required_master_actions': sorted(ORDEM_MASTER_ACTIONS),
                     'required_player_actions': ['joined_campaign_through_ui', 'character_selected_and_session_resumed_in_ui', 'ordem_attribute_check_rolled_in_ui']} ]}}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); (root / 'campaign.json').write_text(json.dumps(payload))
            result = Validator().validate({'exit_code': 0, 'output_path': str(root / 'campaign.json')}, task, root)
        self.assertTrue(result['approved'], result['reason'])


if __name__ == '__main__':
    unittest.main()
