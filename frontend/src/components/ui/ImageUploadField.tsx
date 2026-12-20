import { useAppConfig } from "../../hooks/useAppConfig";
import { useContext, useState, type ChangeEvent, type ReactNode } from "react";
import { resolveMediaUrl, uploadMedia } from "../../api/client";
import { ToastContext } from "./ToastContext";

export const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
]);
const MAX_DIMENSION = 512;
const EXPORT_QUALITY = 0.85;

export interface ImageUploadFieldProps {
  label: string;
  scope: "avatar" | "club_logo";
  currentUrl?: string | null;
  previewNode?: ReactNode;
  onUploaded: (url: string) => void;
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Не удалось загрузить изображение"));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

export async function resizeAndCompressImage(file: File, maxBytes?: number): Promise<Blob> {
  const img = await loadImageFromFile(file);
  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;

  if (!srcWidth || !srcHeight) {
    throw new Error("Не удалось определить размеры изображения");
  }

  const scale = Math.min(1, MAX_DIMENSION / srcWidth, MAX_DIMENSION / srcHeight);
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Не удалось подготовить изображение");
  }
  ctx.drawImage(img, 0, 0, width, height);

  let blob = await canvasToBlob(canvas, "image/webp", EXPORT_QUALITY);
  if (!blob || blob.type !== "image/webp") {
    blob = await canvasToBlob(canvas, "image/jpeg", EXPORT_QUALITY);
  }

  if (!blob || !ALLOWED_MIME_TYPES.has(blob.type)) {
    throw new Error("Не удалось сжать изображение");
  }
  if (maxBytes != null && blob.size > maxBytes) {
    throw new Error(`Изображение превышает лимит ${maxBytes / 1024} КБ даже после сжатия`);
  }

  return blob;
}

export function ImageUploadField({
  label,
  scope,
  currentUrl,
  previewNode,
  onUploaded,
}: ImageUploadFieldProps) {
  const { limits } = useAppConfig();
  const toastCtx = useContext(ToastContext);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resolvedCurrentUrl = resolveMediaUrl(currentUrl);

  const reportError = (msg: string) => {
    setError(msg);
    toastCtx?.toast(msg);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;

    setError(null);

    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      reportError("Выберите изображение PNG, JPEG или WebP");
      return;
    }

    setUploading(true);
    try {
      const blob = await resizeAndCompressImage(file, limits?.max_media_bytes);
      const res = await uploadMedia(blob, scope);
      onUploaded(res.url);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Не удалось загрузить изображение";
      reportError(msg);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="stack">
      <div className="cl-editfile">
        {previewNode ??
          (resolvedCurrentUrl ? (
            <img
              className="crest"
              width={58}
              height={58}
              src={resolvedCurrentUrl}
              alt=""
              style={{ objectFit: "contain" }}
            />
          ) : null)}
        <label className="cl-field">
          <span>{label}</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={uploading}
            onChange={handleFileChange}
          />
        </label>
      </div>
      {uploading ? (
        <small className="muted">Загрузка изображения…</small>
      ) : null}
      {error ? (
        <small className="red" role="alert">
          {error}
        </small>
      ) : null}
    </div>
  );
}
