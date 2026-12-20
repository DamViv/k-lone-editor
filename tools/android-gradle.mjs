// Lance Gradle dans android/ sur Windows, macOS et Linux : node tools/android-gradle.mjs assembleDebug
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const dir = fileURLToPath(new URL("../android/", import.meta.url));
const win = process.platform === "win32";
if (!win) { try { fs.chmodSync(dir + "gradlew", 0o755); } catch (_) { /* tant pis */ } }
const r = spawnSync(win ? "gradlew.bat" : "./gradlew", process.argv.slice(2), { cwd: dir, stdio: "inherit", shell: win });
if (r.error) { console.error("Impossible de lancer Gradle :", r.error.message, "\nIl faut Java 21 (JAVA_HOME) et le SDK Android (ANDROID_HOME). Voir ANDROID.md."); process.exit(1); }
process.exit(r.status === null ? 1 : r.status);
