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

import org.json.JSONObject;

import java.security.MessageDigest;

/**
 * The part Bilancio needs of Ortix's sync centre (client/CentroOrtix.kt in the Ortix repo, API 1): the state of
 * this app's folder, and asking Ortix to open its own screens. No key, device id or password crosses over: Ortix
 * recognises Bilancio by package and certificate, and Bilancio recognises Ortix the same way.
 */
final class CentroOrtix {

    private static final String PACCHETTO = "it.ortix.file";
    private static final String IMPRONTA = "034aeb03a39aeec90e25d7291ee2558b75f4d5ce8c19a12daeb0c0f58e0eb016";
    static final Uri BASE = Uri.parse("content://it.ortix.file.centro/v1");

    private CentroOrtix() { }

    /** JSON {disponibile, codice, spiegazione, percorso}; disponibile is false without a genuine Ortix that knows us. */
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
            }
        } catch (Exception ignored) {
            // Refused, stopped or being updated: the same as absent, and the list keeps working.
        }
        return o.toString();
    }

    /** Opens Ortix's confirmation: "cartella" assigns one, "condividi" chooses the devices. */
    static boolean chiedi(Activity activity, String cosa) {
        String metodo = "cartella".equals(cosa) ? "richiedi_cartella" : "condividi".equals(cosa) ? "condividi" : null;
        if (metodo == null || !autentico(activity)) return false;
        try {
            Bundle risposta = activity.getContentResolver().call(BASE, metodo, null, null);
            @SuppressWarnings("deprecation")
            PendingIntent apri = risposta == null ? null : risposta.getParcelable("apri");
            if (apri == null) return false;
            Bundle opzioni = null;
            if (Build.VERSION.SDK_INT >= 34) {
                opzioni = ActivityOptions.makeBasic().setPendingIntentBackgroundActivityStartMode(
                        ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED).toBundle();
            }
            activity.startIntentSender(apri.getIntentSender(), null, 0, 0, 0, opzioni);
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
