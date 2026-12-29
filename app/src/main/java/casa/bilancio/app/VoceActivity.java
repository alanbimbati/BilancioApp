package casa.bilancio.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

import java.util.ArrayList;

/**
 * The microphone of the shopping list: a small window over whatever is on screen. The phone's own recogniser does
 * the listening, so this app never asks for the microphone; the page in voce.html changes the list and says how.
 */
public class VoceActivity extends Activity {

    private static final int ASCOLTA = 1;

    private WebView web;
    private boolean caricata;
    private String daDire;
    private boolean senzaRiconoscitore;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        web.setBackgroundColor(0xFF18181B);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                caricata = true;
                if (daDire != null) web.evaluateJavascript(daDire, null);
                daDire = null;
            }
        });
        web.addJavascriptInterface(new Archivio(this), "Archivio");
        web.addJavascriptInterface(new Finestra(), "Finestra");
        setContentView(web, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        web.loadUrl("https://appassets.androidplatform.net/assets/www/voce.html");
        if (savedInstanceState == null) ascolta();
    }

    private void ascolta() {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "it-IT")
                // On the phone when the recogniser can; which one that is stays the phone owner's choice.
                .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                .putExtra(RecognizerIntent.EXTRA_PROMPT, "Per esempio: aggiungi latte e pane");
        senzaRiconoscitore = false;
        try {
            startActivityForResult(i, ASCOLTA);
        } catch (ActivityNotFoundException | SecurityException e) {
            senzaRiconoscitore = true;
            di("window.senzaRiconoscitore()");
        }
    }

    private void di(String js) {
        if (caricata) web.evaluateJavascript(js, null);
        else daDire = js;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        // With nothing to listen with, Android still reports the start as cancelled.
        if (requestCode != ASCOLTA || senzaRiconoscitore) return;
        ArrayList<String> detto = resultCode == RESULT_OK && data != null
                ? data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS) : null;
        String testo = detto == null || detto.isEmpty() || detto.get(0) == null ? "" : detto.get(0);
        if (testo.length() > 500) testo = testo.substring(0, 500);
        di("window.sentito(" + JSONObject.quote(testo) + ")");
    }

    private class Finestra {
        @JavascriptInterface
        public void chiudi() { runOnUiThread(VoceActivity.this::finish); }

        @JavascriptInterface
        public void ascolta() { runOnUiThread(VoceActivity.this::ascolta); }
    }
}
