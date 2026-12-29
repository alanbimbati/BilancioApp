package casa.bilancio.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/** The home-screen microphone of the shopping list. It shows nothing of the list or of the accounts. */
public class WidgetSpesa extends AppWidgetProvider {

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        int fisso = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        RemoteViews v = new RemoteViews(context.getPackageName(), R.layout.widget_spesa);
        v.setOnClickPendingIntent(R.id.widget_spesa, PendingIntent.getActivity(context, 0,
                new Intent(context, VoceActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK), fisso));
        manager.updateAppWidget(ids, v);
    }
}
