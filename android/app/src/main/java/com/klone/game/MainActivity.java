package com.klone.game;

import android.graphics.Rect;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;

import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

import java.util.Arrays;

/**
 * K-LONE : le jeu occupe TOUT l'écran (barres système masquées, elles réapparaissent un instant quand on glisse depuis le bord),
 * et l'écran ne s'éteint pas pendant qu'on joue. L'orientation (paysage) est verrouillée dans AndroidManifest.xml.
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        enterImmersiveMode();
        excludeEdgesFromBackGesture();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) enterImmersiveMode();   // après une notification, un changement d'application, etc.
    }

    /**
     * Sur un téléphone en navigation par GESTES, glisser depuis le bord gauche ou droit de l'écran = « retour ». Les boutons du jeu (flèches, saut,
     * choix du robot) sont posés tout contre ces bords : sans précaution, le système peut leur voler le toucher. On demande donc à Android de ne PAS
     * interpréter les bords comme un geste « retour » dans le bas de l'écran (Android limite cette zone à 200 dp de haut par côté).
     */
    private void excludeEdgesFromBackGesture() {
        final View decor = getWindow().getDecorView();
        decor.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
            float density = getResources().getDisplayMetrics().density;
            int width = right - left, height = bottom - top;
            int edge = (int) (72 * density);                   // largeur de la zone protégée, de chaque côté
            int from = Math.max(0, height - (int) (200 * density));
            ViewCompat.setSystemGestureExclusionRects(v, Arrays.asList(new Rect(0, from, edge, height), new Rect(width - edge, from, width, height)));
        });
    }

    private void enterImmersiveMode() {
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }
}
