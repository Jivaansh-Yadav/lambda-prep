import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Eye } from "lucide-react";
import { BackLink } from "@/components/lambda-prep/back-link";
import { NewYear2027Card } from "@/components/lambda-prep/new-year-popup";
import { ModalRoot, ModalSurface } from "@/components/lambda-prep/modal";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/new-year")({
  head: () => ({
    meta: [
      { title: "Happy New Year 2027 Preview | Lambda Prep" },
      { name: "description", content: "Preview of the 1 Jan 2027 New Year greeting popup featuring Fliky and Doxxmarks practice links." },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: NewYearPreviewPage,
});

function NewYearPreviewPage() {
  const [popupOpen, setPopupOpen] = useState(false);

  return (
    <main className="hub-page container pb-20">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <BackLink to="/" label="Home" />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-1.5 rounded-full px-4 text-xs font-semibold"
          onClick={() => setPopupOpen(true)}
        >
          <Eye size={14} aria-hidden="true" />
          Preview as popup modal
        </Button>
      </div>

      <p className="mb-4 text-center text-xs font-medium text-muted-foreground">
        Scheduled automatically from <strong>1 Jan 2027</strong> through <strong>Sunday 10 Jan 2027</strong> (shown <strong>once per visitor</strong>).
      </p>

      <div className="mx-auto max-w-[640px]">
        <NewYear2027Card asPage />
      </div>

      <ModalRoot open={popupOpen} onOpenChange={setPopupOpen}>
        <ModalSurface className="ny27-modal-surface" aria-label="Happy New Year 2027 popup preview">
          <NewYear2027Card onClose={() => setPopupOpen(false)} />
        </ModalSurface>
      </ModalRoot>
    </main>
  );
}
