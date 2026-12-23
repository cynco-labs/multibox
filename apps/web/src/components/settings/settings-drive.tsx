import { api } from "@kael/backend/convex/_generated/api";
import { formatDriveBytes } from "@kael/shared/drive";
import { useRouter, useSearch } from "@tanstack/react-router";
import { useAction, useMutation, useQuery } from "convex/react";
import { useMemo, useState } from "react";

import { BloodScreen } from "#/blood/blood-screen";
import { pickFiles } from "#/lib/pick-files";

function useDriveUpload() {
  const uploadLimitBytes = useQuery(api.drive.overview, {})?.uploadLimitBytes;
  const generateUploadUrl = useMutation(api.drive.generateUploadUrl);
  const commitUpload = useAction(api.drive.commitUpload);
  const [uploading, setUploading] = useState("");

  const upload = async (place: string) => {
    const slash = place.indexOf("/");
    const drive = place.slice(0, slash);
    const folder = place.slice(slash + 1);
    const files = await pickFiles({ multiple: true });
    const [first] = files;
    if (!first) return;
    const total = files.reduce((sum, file) => sum + file.size, 0);
    if (uploadLimitBytes && total > uploadLimitBytes) {
      throw new Error(`Each upload supports up to ${formatDriveBytes(uploadLimitBytes)} total. Split bigger sets into several uploads.`);
    }
    setUploading(files.length === 1 ? first.name : `${files.length} files`);
    try {
      const results = await Promise.allSettled(files.map(async (file) => {
        const path = folder ? `${folder}/${file.name}` : file.name;
        const { url, key } = await generateUploadUrl({ drive, path, sizeBytes: file.size });
        const response = await fetch(url, {
          method: "PUT",
          body: file,
          headers: { "Content-Type": file.type || "application/octet-stream" },
        });
        if (!response.ok) throw new Error(`Upload of ${file.name} failed (${response.status}).`);
        await commitUpload({ drive, path, key });
      }));
      const failure = results.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
    } finally {
      setUploading("");
    }
  };
  return { uploading, upload };
}

export function SettingsDrive() {
  const router = useRouter();
  const requested = useSearch({ strict: false, select: (search): unknown => Reflect.get(search, "drive") });
  const { uploading, upload } = useDriveUpload();
  const facts = useMemo(() => ({ drive: typeof requested === "string" ? requested : "", upload: uploading }), [requested, uploading]);
  const asks = {
    uploadToDrive: upload,
    openFile: (url: string) => void window.open(url, "_blank", "noopener"),
    confirm: async (question: string) => {
      if (!window.confirm(question)) throw new Error("Not confirmed");
    },
    visit: (path: string) => router.history.push(path),
  };
  return <BloodScreen name="settings.drive" facts={facts} asks={asks} />;
}
