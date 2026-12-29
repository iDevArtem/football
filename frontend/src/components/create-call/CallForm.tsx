import { SceneLoading } from "../ui/Feedback";
import { lazy, Suspense } from "react";
import { createPortal } from "react-dom";
import type { CallFormProps } from "./CreateCall";

const CreateCall = lazy(() => import("./CreateCall"));

export function CallForm(props: CallFormProps) {
  return createPortal(
    <Suspense fallback={<SceneLoading label="Открываем форму…" />}>
      <CreateCall {...props} />
    </Suspense>,
    document.body,
  );
}
