import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.samamandi.pos",
  appName: "Sama Mandi POS",
  webDir: "mobile-www",
  server: {
    androidScheme: "https",
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: "#0F766E",
    },
  },
};

export default config;
