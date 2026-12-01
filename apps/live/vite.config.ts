import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";
import { transcriptViewDefine, transcriptViewPlugin } from "./app/config/feature-flags.ts";

export default defineConfig({
  // TRANSCRIPT_VIEW (app/config/feature-flags.ts): a literal false unless EMUNAS_TRANSCRIPT_VIEW=on,
  // and with it off the Transcript tab's module is a stub (`transcriptViewPlugin`).
  plugins: [transcriptViewPlugin(process.env), reactRouter()],
  define: transcriptViewDefine(process.env),
});
