package casa.bilancio.app;

import android.app.Activity;
import android.app.ActivityOptions;
import android.app.PendingIntent;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

import org.json.JSONArray;
import org.json.JSONObject;

import java.security.MessageDigest;

/**
 * The part Bilancio needs of Ortix's sync centre (client/CentroOrtix.kt in the Ortix repo, API 1): where the folder
 * of this app is, because the shared shopping list must stay out of it, whether it is shared and with which devices,
 * and how to open Ortix on it. Bilancio changes nothing by itself. No key, device id or password crosses over:
 * Ortix recognises Bilancio by package and certificate, and Bilancio recognises Ortix the same way.
 */
final class CentroOrtix {

    private static final String PACCHETTO = "it.ortix.file";
    private static final String IMPRONTA = "034aeb03a39aeec90e25d7291ee2558b75f4d5ce8c19a12daeb0c0f58e0eb016";
    static final Uri BASE = Uri.parse("content://it.ortix.file.centro/v1");

    private CentroOrtix() { }

    /** JSON {disponibile, codice, spiegazione, percorso, ultimoArrivo}; disponibile is false without a genuine Ortix that knows us. */
    static String stato(Context c) {
        JSONObject o = new JSONObject();
        try {
            o.put("disponibile", false);
            if (!autentico(c)) return o.toString();
            try (Cursor r = c.getContentResolver().query(Uri.withAppendedPath(BASE, "stato"), null, null, null, null)) {
                if (r == null || !r.moveToFirst()) return o.toString();
                o.put("disponibile", true);
                for (String campo : new String[]{"codice", "spiegazione", "percorso"}) {
                    int i = r.getColumnIndex(campo);
                    if (i >= 0 && !r.isNull(i)) o.put(campo, r.getString(i));
                }
                int i = r.getColumnIndex("ultimo_arrivo");
                if (i >= 0 && !r.isNull(i)) o.put("ultimoArrivo", r.getLong(i));
            }
        } catch (Exception ignored) {
            // Refused, stopped or being updated: the same as absent, and the list keeps working.
        }
        return o.toString();
    }

    /** JSON [{nome, collegato, aggiornato, visto}], empty without Ortix or without a shared folder. */
    static String dispositivi(Context c) {
        JSONArray out = new JSONArray();
        if (!autentico(c)) return out.toString();
        try (Cursor r = c.getContentResolver().query(Uri.withAppendedPath(BASE, "dispositivi"), null, null, null, null)) {
            while (r != null && r.moveToNext()) {
                out.put(new JSONObject().put("nome", testo(r, "nome")).put("collegato", numero(r, "collegato") == 1)
                        .put("aggiornato", numero(r, "aggiornato") == 1).put("visto", numero(r, "visto")));
            }
        } catch (Exception ignored) {
            // as in stato(): the same as absent
        }
        return out.toString();
    }

    private static String testo(Cursor r, String campo) {
        int i = r.getColumnIndex(campo);
        return i >= 0 && !r.isNull(i) ? r.getString(i) : "";
    }

    private static long numero(Cursor r, String campo) {
        int i = r.getColumnIndex(campo);
        return i >= 0 && !r.isNull(i) ? r.getLong(i) : 0;
    }

    /**
     * Asks Ortix for one of its own screens about this app's folder and opens it; {@code percorso} is only a
     * proposal Ortix shows before using. False when there is no Ortix to ask, or it is too old to know the screen.
     */
    static boolean apri(Activity activity, String metodo, String percorso) {
        if (!autentico(activity)) return false;
        try {
            Bundle esito = activity.getContentResolver().call(BASE, metodo, percorso, null);
            PendingIntent apri = esito == null ? null : esito.getParcelable("apri");
            if (apri == null) return false;
            activity.runOnUiThread(() -> {
                try {
                    Bundle opzioni = null;
                    // Android 14 no longer lets a PendingIntent of another app open a screen unless the sender says so.
                    if (Build.VERSION.SDK_INT >= 34) {
                        opzioni = ActivityOptions.makeBasic().setPendingIntentBackgroundActivityStartMode(
                                ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED).toBundle();
                    }
                    activity.startIntentSender(apri.getIntentSender(), null, 0, 0, 0, opzioni);
                } catch (Exception ignored) {
                    // Ortix went away between the answer and the tap
                }
            });
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /** Another app could claim the same name where Ortix is not installed. */
    @SuppressWarnings("deprecation")
    private static boolean autentico(Context c) {
        try {
            Signature[] firme;
            if (Build.VERSION.SDK_INT >= 28) {
                PackageInfo p = c.getPackageManager().getPackageInfo(PACCHETTO, PackageManager.GET_SIGNING_CERTIFICATES);
                firme = p.signingInfo == null ? null : p.signingInfo.getApkContentsSigners();
            } else {
                firme = c.getPackageManager().getPackageInfo(PACCHETTO, PackageManager.GET_SIGNATURES).signatures;
            }
            if (firme == null || firme.length != 1) return false;
            StringBuilder s = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(firme[0].toByteArray())) s.append(String.format("%02x", b));
            return IMPRONTA.equals(s.toString());
        } catch (Exception e) {
            return false;
        }
    }
}
