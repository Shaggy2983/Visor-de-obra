package com.coordinate.bitacora;

import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;

import com.google.androidbrowserhelper.trusted.LauncherActivity;
import com.google.androidbrowserhelper.trusted.TwaLauncher;

/**
 * Abre la app siempre en Chrome si está instalado, aunque el navegador
 * predeterminado del teléfono sea otro (Samsung Internet, por ejemplo).
 * Con Samsung Internet la realidad aumentada pedía la cámara y no
 * arrancaba, y el dictado por voz bloqueaba la pestaña. Sin Chrome (o
 * desactivado) se usa el navegador predeterminado, como antes.
 */
public class LanzadorChrome extends LauncherActivity {

    private static final String[] CHROMES = {
        "com.android.chrome",       // Chrome
        "com.chrome.beta",          // Chrome Beta
    };

    @Override
    protected TwaLauncher createTwaLauncher() {
        return new TwaLauncher(this, chromeInstalado());
    }

    private String chromeInstalado() {
        PackageManager pm = getPackageManager();
        for (String paquete : CHROMES) {
            try {
                ApplicationInfo info = pm.getApplicationInfo(paquete, 0);
                if (info.enabled) return paquete;
            } catch (PackageManager.NameNotFoundException e) {
                // no está: se prueba el siguiente
            }
        }
        return null; // sin Chrome: el predeterminado
    }
}
