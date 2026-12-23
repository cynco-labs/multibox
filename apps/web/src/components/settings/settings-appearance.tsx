import { api } from "@kael/backend/convex/_generated/api";
import { MAX_WALLPAPER_BYTES, MAX_WALLPAPERS, WALLPAPER_ACCEPT } from "@kael/backend/convex/lib/wallpapers";
import { useUploadFile } from "@convex-dev/r2/react";
import { useMutation } from "convex/react";
import { useTheme } from "next-themes";
import { useMemo, useState } from "react";

import { BloodScreen } from "#/blood/blood-screen";
import { PierreDiffView, usePierreDiffPreferences } from "#/components/ai-elements/pierre-diff-view";
import { Wallpaper } from "#/components/wallpaper";
import { choice, DIFF_COLORS, MARKDOWN_VIEWS, setThemeColors, TEXT_SIZES, updateAppearance, useAppearance } from "#/lib/appearance";
import { MODE_OPTIONS, PALETTES, setPalette, usePalette } from "#/lib/palette";
import { PULL_REQUEST_FILE_KINDS } from "#/lib/pull-request-file-kind";
import { normalizeHex, resolveThemeColors, THEME_COLORS, type ThemeColors } from "#/lib/theme-colors";
import { useWallpaper } from "#/lib/wallpaper";

const FIXED = {
  modes: MODE_OPTIONS.map(({ value, label }) => ({ value, label })),
  palettes: PALETTES.map(({ id, label }) => ({ value: id, label })),
  textSizes: TEXT_SIZES.map(({ value, label }) => ({ value, label })),
  diffColorChoices: DIFF_COLORS.map(({ value, label }) => ({ value, label })),
  markdownViews: MARKDOWN_VIEWS.map(({ value, label }) => ({ value, label })),
  fileKinds: PULL_REQUEST_FILE_KINDS.map(({ value, label }) => ({ value, label })),
  maxWallpapers: MAX_WALLPAPERS,
};
const NO_COLORS: ThemeColors = {};

const SAMPLE_PATCH = `diff --git a/src/add.ts b/src/add.ts
--- a/src/add.ts
+++ b/src/add.ts
@@ -1,3 +1,3 @@
 export function add(a: number, b: number) {
-  return a - b;
+  return a + b;
 }
`;

function pickFile(accept: string) {
  return new Promise<File | undefined>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", () => resolve(input.files?.[0]));
    input.addEventListener("cancel", () => resolve(undefined));
    input.click();
  });
}

function useWallpaperUpload() {
  const uploadFile = useUploadFile(api.imageUploads);
  const add = useMutation(api.wallpapers.add);
  const [progress, setProgress] = useState<number | null>(null);

  const upload = async () => {
    const file = await pickFile(WALLPAPER_ACCEPT);
    if (!file) return;
    if (!WALLPAPER_ACCEPT.split(",").includes(file.type)) throw new Error("Choose a PNG, JPEG, WebP, AVIF or GIF image.");
    if (file.size > MAX_WALLPAPER_BYTES) throw new Error("Wallpapers can be at most 15 MB.");
    setProgress(0);
    try {
      const key = await uploadFile(file, {
        onProgress: ({ loaded, total }) => setProgress(Math.floor((loaded / total) * 100)),
      });
      await add({ key });
    } finally {
      setProgress(null);
    }
  };
  return { progress, upload };
}

export function SettingsAppearance() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const palette = usePalette();
  const appearance = useAppearance();
  const { diffStyle, lineDiffType, setDiffStyle } = usePierreDiffPreferences();
  const wallpaper = useWallpaper();
  const { progress, upload } = useWallpaperUpload();
  const mode = theme ?? "dark";
  const shade = resolvedTheme === "light" ? "light" : "dark";
  const { chatTextSize, codeTextSize, diffColors, markdownView, hiddenPullRequestFiles } = appearance;
  const custom = appearance.colors[palette]?.[shade] ?? NO_COLORS;
  const colors = useMemo(() => resolveThemeColors(palette, shade, custom), [custom, palette, shade]);

  const facts = useMemo(() => ({
    look: {
      ...FIXED,
      mode,
      palette,
      shade,
      custom: Object.keys(custom).length > 0,
      colors,
      chatTextSize,
      codeTextSize,
      diffView: diffStyle,
      diffColors,
      markdownView,
      hidden: hiddenPullRequestFiles,
    },
    upload: progress,
  }), [chatTextSize, codeTextSize, colors, custom, diffColors, diffStyle, hiddenPullRequestFiles, markdownView, mode, palette, progress, shade]);

  const asks = {
    mode: setTheme,
    palette: (id: string) => {
      const chosen = PALETTES.find((option) => option.id === id);
      if (chosen) setPalette(chosen.id);
    },
    resetColors: () => setThemeColors(palette, shade, {}),
    ...Object.fromEntries(THEME_COLORS.map((color) => [`color.${color}`, (value: string) => {
      const hex = normalizeHex(value);
      if (hex && hex !== colors[color]) setThemeColors(palette, shade, { ...custom, [color]: hex });
    }])),
    chatTextSize: (size: string) => updateAppearance({ chatTextSize: choice(TEXT_SIZES, size, chatTextSize) }),
    codeTextSize: (size: string) => updateAppearance({ codeTextSize: choice(TEXT_SIZES, size, codeTextSize) }),
    diffView: (style: string) => setDiffStyle(style === "split" ? "split" : "unified"),
    diffColors: (pair: string) => updateAppearance({ diffColors: choice(DIFF_COLORS, pair, diffColors) }),
    markdownView: (view: string) => updateAppearance({ markdownView: choice(MARKDOWN_VIEWS, view, markdownView) }),
    toggleHidden: (toggled: string) => updateAppearance({
      hiddenPullRequestFiles: PULL_REQUEST_FILE_KINDS
        .map(({ value }) => value)
        .filter((kind) => hiddenPullRequestFiles.includes(kind) !== (kind === toggled)),
    }),
    uploadWallpaper: upload,
  };

  const parts = {
    wallpaper: wallpaper.url ? <Wallpaper key={wallpaper.key} url={wallpaper.url} effect={wallpaper.effect} /> : null,
    diff: <PierreDiffView patch={SAMPLE_PATCH} fileName="src/add.ts" diffStyle={diffStyle} lineDiffType={lineDiffType} />,
  };

  return <BloodScreen name="settings.appearance" facts={facts} asks={asks} parts={parts} />;
}
