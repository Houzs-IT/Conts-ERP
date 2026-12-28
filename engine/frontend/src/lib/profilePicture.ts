import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import { prepareImageForUpload } from "./imagePipeline";

export const PROFILE_PIC_MAX_DIMENSION = 1000;
export const PROFILE_PIC_MAX_BYTES = 5 * 1024 * 1024;

export function useProfilePicUrl(
  userId: number | string | null | undefined,
  hasImage?: boolean | string | null,
): { src: string | null; error: string | null } {
  const enabled = !!userId && !!hasImage;
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      setSrc(null);
      setError(null);
      return;
    }
    let url: string | null = null;
    let cancelled = false;
    const cacheKey = typeof hasImage === "string" ? `?k=${encodeURIComponent(hasImage)}` : "";
    api
      .fetchBlobUrl(`/api/users/${userId}/profile-pic${cacheKey}`)
      .then((u) => {
        if (cancelled) {
          URL.revokeObjectURL(u);
        } else {
          url = u;
          setSrc(u);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setSrc(null);
        setError((e as { message?: string } | null)?.message || "Photo unavailable");
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [userId, enabled, hasImage]);

  return { src, error };
}

export type ProfilePictureWriter = {
  busy: boolean;
  upload: (rawFile: File) => Promise<string | null>;
  remove: () => Promise<string | null>;
};

export function useProfilePicture(onChanged: () => Promise<void> | void): ProfilePictureWriter {
  const [busy, setBusy] = useState(false);

  const upload = useCallback(
    async (rawFile: File): Promise<string | null> => {
      if (!rawFile.type.startsWith("image/")) return "Pick an image file";
      setBusy(true);
      try {
        const { file } = await prepareImageForUpload(rawFile, {
          maxDimension: PROFILE_PIC_MAX_DIMENSION,
          wantThumb: false,
        });
        if (file.size > PROFILE_PIC_MAX_BYTES) return "Image must be under 5 MB";
        await api.putBinary(
          `/api/users/me/profile-pic?name=${encodeURIComponent(file.name)}`,
          file,
          file.type,
        );
        await onChanged();
        return null;
      } catch (e: unknown) {
        return (e as { message?: string } | null)?.message || "Upload failed";
      } finally {
        setBusy(false);
      }
    },
    [onChanged],
  );

  const remove = useCallback(async (): Promise<string | null> => {
    setBusy(true);
    try {
      await api.del("/api/users/me/profile-pic");
      await onChanged();
      return null;
    } catch (e: unknown) {
      return (e as { message?: string } | null)?.message || "Something went wrong. Please try again.";
    } finally {
      setBusy(false);
    }
  }, [onChanged]);

  return { busy, upload, remove };
}
