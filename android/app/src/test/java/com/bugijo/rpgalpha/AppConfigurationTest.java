package com.bugijo.rpgalpha;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class AppConfigurationTest {

    @Test
    public void buildConfigMatchesTheInstallableAlpha() {
        assertEquals("com.bugijo.rpgalpha", BuildConfig.APPLICATION_ID);
        assertEquals("1.0", BuildConfig.VERSION_NAME);
        assertEquals(1, BuildConfig.VERSION_CODE);
        assertTrue(BuildConfig.DEBUG);
    }
}
