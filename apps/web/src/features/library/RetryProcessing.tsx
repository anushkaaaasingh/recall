import { ErrorAlert } from "../../components/ui/Alert";
import { Button } from "../../components/ui/Button";
import { useReprocessDocument } from "./documentsApi";

/**
 * Retry control for an item that failed to process. On success the item goes back to
 * Queued, and the screen's polling picks up its progress from there.
 */
export function RetryProcessing({ id, title }: { id: string; title: string }) {
  const retry = useReprocessDocument(id);
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        variant="secondary"
        isLoading={retry.isPending}
        loadingText="Retrying…"
        // Several failed rows can be on one screen, so the name says which item.
        aria-label={`Retry processing “${title}”`}
        onClick={() => {
          retry.mutate();
        }}
      >
        Retry
      </Button>
      {retry.isError ? <ErrorAlert>{retry.error.message}</ErrorAlert> : null}
    </div>
  );
}
