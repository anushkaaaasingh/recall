import {
  CONVERSATION_TITLE_MAX_LENGTH,
  QUESTION_MAX_LENGTH,
  type Citation,
  type ConversationSummary,
  type Message,
} from "@recall/shared";
import { useEffect, useRef, useState, type KeyboardEvent, type SubmitEvent } from "react";
import { Link, NavLink, useNavigate, useParams, useSearchParams } from "react-router";
import { ErrorAlert } from "../../components/ui/Alert";
import { Button } from "../../components/ui/Button";
import { TextArea } from "../../components/ui/TextArea";
import { TextField } from "../../components/ui/TextField";
import { ApiClientError } from "../../lib/api";
import { useDocument } from "../library/documentsApi";
import { formatDate } from "../library/status";
import { pageLabel } from "../search/Highlighted";
import { AnswerText, passageLink } from "./AnswerText";
import {
  useAsk,
  useConversation,
  useConversations,
  useDeleteConversation,
  useRenameConversation,
} from "./askApi";

const OBJECT_ID = /^[a-f0-9]{24}$/i;
const linkClass = "text-sm font-medium text-accent underline-offset-2 hover:underline";

/** `/ask` starts a conversation (optionally about one item); `/ask/:id` continues one. */
export function AskPage() {
  const { id } = useParams();
  const conversationId = id !== undefined && OBJECT_ID.test(id) ? id : undefined;
  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
      <aside
        aria-label="Conversations"
        className={`flex flex-col gap-3 lg:w-64 lg:shrink-0 ${id !== undefined ? "hidden lg:flex" : ""}`}
      >
        <ConversationList />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col gap-6">
        {id === undefined ? (
          <NewConversation />
        ) : conversationId ? (
          <ConversationView key={conversationId} id={conversationId} />
        ) : (
          <ConversationMissing />
        )}
      </div>
    </div>
  );
}

function ConversationList() {
  const conversations = useConversations();
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">Conversations</h2>
        <Link to="/ask" className={linkClass}>
          New
        </Link>
      </div>
      {conversations.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          Loading…
        </p>
      ) : conversations.isError ? (
        <div className="flex flex-col items-start gap-2">
          <ErrorAlert>{conversations.error.message}</ErrorAlert>
          <Button variant="secondary" onClick={() => void conversations.refetch()}>
            Try again
          </Button>
        </div>
      ) : conversations.data.pages[0]?.items.length === 0 ? (
        <p className="text-sm text-ink-muted">No conversations yet.</p>
      ) : (
        <>
          <ul className="flex flex-col gap-1">
            {conversations.data.pages
              .flatMap((page) => page.items)
              .map((conversation) => (
                <li key={conversation.id}>
                  <NavLink
                    to={`/ask/${conversation.id}`}
                    className={({ isActive }) =>
                      `flex min-h-11 flex-col justify-center rounded-md px-3 py-2 text-sm ${
                        isActive
                          ? "bg-surface font-semibold text-ink shadow-sm"
                          : "text-ink-muted hover:bg-surface hover:text-ink"
                      }`
                    }
                  >
                    <span className="truncate">{conversation.title}</span>
                    <span className="text-xs font-normal text-ink-muted">
                      {formatDate(conversation.updatedAt)}
                      {conversation.documentId ? " · One item" : ""}
                    </span>
                  </NavLink>
                </li>
              ))}
          </ul>
          {conversations.hasNextPage ? (
            <Button
              variant="secondary"
              disabled={conversations.isFetchingNextPage}
              onClick={() => void conversations.fetchNextPage()}
            >
              {conversations.isFetchingNextPage ? "Loading…" : "Show more"}
            </Button>
          ) : null}
        </>
      )}
    </>
  );
}

function ConversationMissing() {
  return (
    <div className="flex flex-col items-start gap-3">
      <Link to="/ask" className={linkClass}>
        ← All conversations
      </Link>
      <h1 className="text-2xl font-semibold text-ink">Conversation not found</h1>
      <p className="text-sm text-ink-muted">It may have been deleted.</p>
    </div>
  );
}

/** The item a question is limited to, by its title. */
function ScopeNote({ documentId, onClear }: { documentId: string; onClear?: () => void }) {
  const document = useDocument(documentId);
  const missing = document.error instanceof ApiClientError && document.error.status === 404;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-surface px-4 py-3 text-sm">
      <span className="text-ink-muted">Asking about</span>
      {document.data ? (
        <Link
          to={`/library/${documentId}`}
          className="min-w-0 break-words font-medium text-accent underline-offset-2 hover:underline"
        >
          {document.data.title}
        </Link>
      ) : (
        <span className="font-medium text-ink">
          {missing ? "an item that no longer exists" : "one item"}
        </span>
      )}
      {onClear ? (
        <button type="button" onClick={onClear} className={`${linkClass} min-h-11`}>
          Ask about the whole library instead
        </button>
      ) : null}
    </div>
  );
}

function NewConversation() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const raw = params.get("documentId");
  const documentId = raw !== null && OBJECT_ID.test(raw) ? raw.toLowerCase() : undefined;
  const ask = useAsk();
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold text-ink">Ask your library</h1>
        <p className="text-sm text-ink-muted">
          Answers come only from what you&apos;ve saved, with links to the passages they use. If
          your library doesn&apos;t cover a question, Recall says so instead of guessing.
        </p>
      </div>
      {documentId ? (
        <ScopeNote
          documentId={documentId}
          onClear={() => {
            setParams({});
          }}
        />
      ) : null}
      {ask.isPending ? <PendingTurn question={ask.variables.question} /> : null}
      <AskForm
        ask={ask}
        onAsk={(question, done) => {
          ask.mutate(
            { question, ...(documentId ? { documentId } : {}) },
            {
              onSuccess: (data) => {
                done();
                void navigate(`/ask/${data.conversation.id}`, { replace: true });
              },
            },
          );
        }}
        autoFocus
      />
    </>
  );
}

function ConversationView({ id }: { id: string }) {
  const conversation = useConversation(id);
  const ask = useAsk();
  const endRef = useRef<HTMLDivElement>(null);
  const count = conversation.data?.messages.length ?? 0;

  // Keep the newest turn in view as answers arrive.
  useEffect(() => {
    if (count > 0) endRef.current?.scrollIntoView({ block: "end" });
  }, [count, ask.isPending]);

  if (conversation.isPending) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        Loading…
      </p>
    );
  }
  if (conversation.isError) {
    if (conversation.error instanceof ApiClientError && conversation.error.status === 404) {
      return <ConversationMissing />;
    }
    return (
      <div className="flex flex-col items-start gap-3">
        <ErrorAlert>{conversation.error.message}</ErrorAlert>
        <Button variant="secondary" onClick={() => void conversation.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const { conversation: summary, messages } = conversation.data;
  const backTo = `/ask/${id}`;
  return (
    <>
      <ConversationHeader summary={summary} />
      {summary.documentId ? <ScopeNote documentId={summary.documentId} /> : null}
      <ol aria-label="Messages" className="flex flex-col gap-4">
        {messages.map((message) => (
          <li key={message.id}>
            <Turn message={message} backTo={backTo} />
          </li>
        ))}
      </ol>
      {ask.isPending ? <PendingTurn question={ask.variables.question} /> : null}
      <div ref={endRef} />
      <AskForm
        ask={ask}
        label="Ask a follow-up"
        onAsk={(question, done) => {
          ask.mutate({ conversationId: id, question }, { onSuccess: done });
        }}
      />
    </>
  );
}

function ConversationHeader({ summary }: { summary: ConversationSummary }) {
  const rename = useRenameConversation(summary.id);
  const remove = useDeleteConversation(summary.id);
  const navigate = useNavigate();
  const [mode, setMode] = useState<"view" | "rename" | "delete">("view");
  const fieldError =
    rename.error instanceof ApiClientError ? rename.error.fieldErrors?.title?.[0] : undefined;

  function onRename(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get("title");
    const title = typeof value === "string" ? value.trim() : "";
    rename.mutate(title, {
      onSuccess: () => {
        setMode("view");
      },
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <Link to="/ask" className={`${linkClass} lg:hidden`}>
        ← All conversations
      </Link>
      {mode === "rename" ? (
        <form onSubmit={onRename} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <TextField
            label="Conversation name"
            name="title"
            defaultValue={summary.title}
            maxLength={CONVERSATION_TITLE_MAX_LENGTH}
            required
            autoFocus
            error={fieldError}
            className="flex-1"
          />
          <div className="flex gap-3">
            <Button type="submit" isLoading={rename.isPending} loadingText="Saving…">
              Save
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                rename.reset();
                setMode("view");
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="min-w-0 break-words text-2xl font-semibold text-ink">{summary.title}</h1>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setMode("rename");
              }}
            >
              Rename
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setMode("delete");
              }}
            >
              Delete
            </Button>
          </div>
        </div>
      )}
      {rename.isError && !fieldError ? <ErrorAlert>{rename.error.message}</ErrorAlert> : null}
      {mode === "delete" ? (
        <div
          role="group"
          aria-labelledby="confirm-delete-conversation"
          className="flex flex-col items-start gap-3 rounded-md border border-border bg-surface p-4"
        >
          <p id="confirm-delete-conversation" className="text-sm font-medium text-ink">
            Delete this conversation and all its messages? Your library isn&apos;t affected. This
            can&apos;t be undone.
          </p>
          {remove.isError ? <ErrorAlert>{remove.error.message}</ErrorAlert> : null}
          <div className="flex flex-wrap gap-3">
            <Button
              variant="danger"
              isLoading={remove.isPending}
              loadingText="Deleting…"
              onClick={() => {
                remove.mutate(undefined, {
                  onSuccess: () => void navigate("/ask", { replace: true }),
                });
              }}
            >
              Yes, delete
            </Button>
            <Button
              variant="secondary"
              autoFocus
              onClick={() => {
                remove.reset();
                setMode("view");
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Turn({ message, backTo }: { message: Message; backTo: string }) {
  if (message.role === "user") {
    return (
      <div className="ml-auto max-w-prose rounded-xl bg-accent px-4 py-3 text-sm text-accent-ink sm:ml-12">
        <h2 className="sr-only">You asked</h2>
        <p className="whitespace-pre-wrap break-words">{message.content}</p>
      </div>
    );
  }
  const insufficient = message.insufficientEvidence === true;
  return (
    <article
      className={`flex flex-col gap-3 rounded-xl border p-4 ${
        insufficient ? "border-dashed border-border bg-canvas" : "border-border bg-surface"
      }`}
    >
      <h2 className={insufficient ? "text-sm font-semibold text-ink" : "sr-only"}>
        {insufficient ? "Not enough evidence in your library" : "Answer"}
      </h2>
      <AnswerText content={message.content} citations={message.citations} backTo={backTo} />
      {message.citations.length > 0 ? (
        <Sources citations={message.citations} backTo={backTo} />
      ) : null}
    </article>
  );
}

function Sources({ citations, backTo }: { citations: readonly Citation[]; backTo: string }) {
  return (
    <section aria-label="Sources" className="flex flex-col gap-2 border-t border-border pt-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Sources</h3>
      <ol className="flex flex-col gap-2">
        {citations.map((citation) => {
          const pages = pageLabel(citation.pageStart, citation.pageEnd);
          return (
            <li key={citation.index} className="flex gap-2 text-sm">
              <span className="font-semibold text-ink-muted">[{citation.index}]</span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <Link
                  to={passageLink(citation)}
                  state={{ backTo }}
                  className="break-words font-medium text-accent underline-offset-2 hover:underline"
                >
                  {citation.title}
                  {pages ? <span className="font-normal text-ink-muted"> · {pages}</span> : null}
                </Link>
                <p className="break-words text-xs text-ink-muted">{citation.excerpt}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function PendingTurn({ question }: { question: string }) {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <div className="ml-auto max-w-prose rounded-xl bg-accent/80 px-4 py-3 text-sm text-accent-ink sm:ml-12">
        <p className="whitespace-pre-wrap break-words">{question}</p>
      </div>
      <p role="status" className="text-sm text-ink-muted">
        Finding passages in your library and writing an answer…
      </p>
    </div>
  );
}

type AskMutation = ReturnType<typeof useAsk>;

function AskForm({
  ask,
  onAsk,
  label = "Your question",
  autoFocus = false,
}: {
  ask: AskMutation;
  /** `done` clears the box; call it only once the answer is saved, so a failure keeps it. */
  onAsk: (question: string, done: () => void) => void;
  label?: string;
  autoFocus?: boolean;
}) {
  const [question, setQuestion] = useState("");
  const trimmed = question.trim();
  const error = ask.isError ? ask.error : undefined;
  const fieldError = error instanceof ApiClientError ? error.fieldErrors?.question?.[0] : undefined;

  function submit() {
    if (!trimmed || ask.isPending) return;
    onAsk(trimmed, () => {
      setQuestion("");
    });
  }

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter adds a line.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      {error && !fieldError ? (
        <AskError error={error} onRetry={submit} canRetry={trimmed !== ""} />
      ) : null}
      <TextArea
        label={label}
        name="question"
        value={question}
        onChange={(event) => {
          setQuestion(event.target.value);
        }}
        onKeyDown={onKeyDown}
        maxLength={QUESTION_MAX_LENGTH}
        rows={3}
        className="[&_textarea]:min-h-24"
        hint="Press Enter to send, Shift+Enter for a new line."
        error={fieldError}
        disabled={ask.isPending}
        autoFocus={autoFocus}
      />
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-ink-muted">
          {question.length > QUESTION_MAX_LENGTH - 200
            ? `${String(QUESTION_MAX_LENGTH - question.length)} characters left`
            : ""}
        </span>
        <Button
          type="submit"
          isLoading={ask.isPending}
          loadingText="Answering…"
          disabled={!trimmed || ask.isPending}
        >
          Ask
        </Button>
      </div>
    </form>
  );
}

function AskError({
  error,
  onRetry,
  canRetry,
}: {
  error: Error;
  onRetry: () => void;
  canRetry: boolean;
}) {
  const status = error instanceof ApiClientError ? error.status : 0;
  const code = error instanceof ApiClientError ? error.code : undefined;
  // Retrying won't help with a full conversation, a refusal or setup problems.
  const retryable =
    canRetry &&
    status !== 409 &&
    code !== "ANSWER_REFUSED" &&
    !(error instanceof ApiClientError && error.details?.reason === "CHAT_NOT_CONFIGURED");
  return (
    <div className="flex flex-col items-start gap-3">
      <ErrorAlert>
        {error.message}
        {status === 409 ? (
          <>
            {" "}
            <Link to="/ask" className="font-medium underline">
              Start a new conversation
            </Link>
          </>
        ) : null}
      </ErrorAlert>
      {retryable ? (
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
