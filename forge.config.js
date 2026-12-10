// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0 AND MIT
const { FusesPlugin } = require("@electron-forge/plugin-fuses");
const { FuseV1Options, FuseVersion } = require("@electron/fuses");
const path = require("path");
const { adhocSign } = require("./scripts/adhoc-sign.js");

module.exports = {
  outDir: "dist",
  packagerConfig: {
    asar: true,
    // Only what the app runs ships: no tests, docs, build scripts or previous build output.
    // Every dot-folder at the root (.git, .github, editor and tool folders) stays out too.
    // LICENSE, NOTICE and THIRD-PARTY-NOTICES.md do ship (they travel with every copy of the app).
    ignore: [
      /^\/(test|docs|scripts|dist|out|\.[^/]+)(\/|$)/,
      /^\/(package-lock\.json|PROGRESS\.md|\.npmrc|\.gitignore|README\.md|CHANGELOG\.md|CONTRIBUTING\.md|SECURITY\.md|forge\.config\.js)$/,
      // Allowlist at the root: anything not named here (cookies.json, notes, AGENTS.md, TRADEMARKS.md, new files) stays out.
      /^\/(?!(main\.js|package\.json|app|core|src|plugins|themes|node_modules|LICENSE|NOTICE|THIRD-PARTY-NOTICES\.md)(\/|$))[^/]+/,
      // The shell loads Ace only from src-min-noconflict (app/index.html); the other three builds are ~49 MB unused.
      /^\/node_modules\/ace-builds\/(src|src-min|src-noconflict)(\/|$)/,
    ],
    // Readable copies for people: BetterMusicMac.app/Contents/Resources/LICENSE, NOTICE and THIRD-PARTY-NOTICES.md
    extraResource: ["LICENSE", "NOTICE", "THIRD-PARTY-NOTICES.md"],
    icon: "app/lib/assets/icon",
    name: "BetterMusicMac",
    appBundleId: "com.jedbrn.tunely",
    appCategoryType: "public.app-category.music",
    appCopyright: "Copyright (c) 2026 Jed Brown. PolyForm-Noncommercial-1.0.0. Includes BetterSoundCloud, Copyright (c) 2023 Alireza Karimi Jafari (MIT).",
    electronDist: path.join(__dirname, 'node_modules', 'electron', 'dist'),
  },
  rebuildConfig: {},
  hooks: {
    // macOS: re-seal the bundle with an ad-hoc signature (scripts/adhoc-sign.js says why). Skipped when a real
    // signing identity is configured (packagerConfig.osxSign), so it can never replace a Developer ID signature.
    postPackage: async (forgeConfig, result, sign = adhocSign) => {
      if (result.platform !== "darwin" || (forgeConfig.packagerConfig && forgeConfig.packagerConfig.osxSign)) return;
      const name = (forgeConfig.packagerConfig && forgeConfig.packagerConfig.name) || "BetterMusicMac";
      for (const dir of result.outputPaths) sign(path.join(dir, name + ".app"));
    },
  },
  makers: [
    {
      name: "@electron-forge/maker-squirrel",
      platforms: ["win32"],
      config: {
        name: "BetterMusicMac",
        icon: "app/lib/assets/icon.ico",
      },
    },
    {
      name: "@electron-forge/maker-wix",
      platforms: ["win32"],
      config: {
        language: 1033,
        icon: "app/lib/assets/icon.ico",
        manufacturer: 'Jed Brown'
      },
    },
    {
      name: "@electron-forge/maker-zip",
      platforms: ["win32", "darwin"],
    },
  ],
  plugins: [
    {
      name: "@electron-forge/plugin-auto-unpack-natives",
      config: {},
    },
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};
