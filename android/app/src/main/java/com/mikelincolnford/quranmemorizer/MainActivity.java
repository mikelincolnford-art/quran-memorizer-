package com.mikelincolnford.quranmemorizer;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(BackgroundPlaybackPlugin.class); // keeps playing with the screen off
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
