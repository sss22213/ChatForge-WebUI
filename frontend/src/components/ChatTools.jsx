import { useEffect, useRef, useState } from "react";
import {
  ArrowDown, Bot, ChevronRight, Combine, Download, Eraser, GitFork, ListOrdered, Loader2,
  LockOpen, MemoryStick, MessageCircleQuestion, MessagesSquare, Plus, SlidersHorizontal, X,
} from "lucide-react";
import { activeChatModel, contextMessages, sessionFor, useChat } from "../store/chat";
import { useT } from "../i18n";
import { fetchLookupStatus, updateLookup } from "../lib/api";
import { AgentSettings } from "./SettingsModal";
import { ForkDialog } from "./ForkConversation";

const modelKey = (name) => name.replace(/:latest$/, "");
const gib = (bytes) => (bytes / 2 ** 30).toFixed(2) + " GiB";

// 一個模型可能有多個 blob。小型投影器不應蓋掉已鎖定的大查表。
function summarizeLookup(data, model) {
  if (!data.enabled) return { state: "disabled" };
  const tables = data.tables.filter((table) => table.models.includes(modelKey(model)));
  if (!tables.length) return { state: data.released?.[modelKey(model)] || "idle" };
  const failed = tables.find((table) => table.state === "fallback");
  const state = ["fallback", "locking", "pending", "locked", "small"]
    .find((name) => tables.some((table) => table.state === name));
  return {
    state,
    locked: tables.reduce((sum, table) => sum + table.locked_bytes, 0),
    total: tables.reduce((sum, table) => sum + table.total_bytes, 0),
    detail: failed?.detail,
  };
}

function useLookup(model, expanded) {
  const [info, setInfo] = useState(null);
  const [action, setAction] = useState("");
  const [error, setError] = useState(null);
  const change = async (name) => {
    if (!model || action) return;
    setAction(name);
    setError(null);
    try {
      const result = summarizeLookup(await updateLookup(model, name), model);
      setInfo({ ...result, model });
    } catch (e) {
      setError({ model, message: e.message });
    } finally {
      setAction("");
    }
  };
  useEffect(() => {
    if (!model || action) return;
    let timer;
    let request;
    const refresh = async () => {
      clearTimeout(timer);
      request?.abort();
      if (document.hidden) return;
      request = new AbortController();
      const { signal } = request;
      let result;
      try {
        result = summarizeLookup(await fetchLookupStatus(signal), model);
      } catch {
        result = { state: "error" };
      }
      if (signal.aborted) return;
      setInfo({ ...result, model });
      const tracking = expanded || ["pending", "locking"].includes(result.state);
      if (result.state !== "disabled") timer = setTimeout(refresh, tracking ? 3000 : 15000);
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    document.addEventListener("ollama-lookup-changed", refresh);
    return () => {
      clearTimeout(timer);
      request?.abort();
      document.removeEventListener("visibilitychange", refresh);
      document.removeEventListener("ollama-lookup-changed", refresh);
    };
  }, [model, expanded, action]);
  return {
    lookup: model && info?.model === model ? info : null,
    action, change, error: error?.model === model ? error.message : null,
  };
}

function ToolsDialog({ title, close, children }) {
  const t = useT();
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={close}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      className="m-auto max-h-[88dvh] w-[min(34rem,94vw)] rounded-2xl border border-ink-600 bg-ink-850 text-gray-200 shadow-2xl backdrop:bg-black/60">
      <div>
        <div className="sticky top-0 flex items-center justify-between border-b border-ink-700 bg-ink-850 px-5 py-3">
          <h2 className="font-semibold">{title}</h2>
          <button aria-label={t("done")} onClick={close} className="rounded-lg p-1.5 text-gray-400 hover:bg-ink-700"><X size={18} /></button>
        </div>
        <div className="space-y-4 px-5 py-4 text-sm">{children}</div>
      </div>
    </dialog>
  );
}

export default function ChatTools() {
  const t = useT();
  const [{ panel, forkId }, setPanel] = useState({});
  const lastId = useChat((s) => {
    const last = s.currentConversation()?.messages?.at(-1);
    return last?.role === "reset" ? null : last?.id;
  });
  const compact = useChat((s) => s.compact);
  const compacting = useChat((s) => s.compacting);
  const compactingHere = useChat((s) => !!s.currentId && s.compacting === s.currentId);
  const canCompact = useChat((s) => contextMessages(s.currentConversation()?.messages).length >= 3);
  const busy = useChat((s) => !!sessionFor(s).run) || compactingHere;
  const model = useChat((s) => activeChatModel(s, s.currentConversation()));
  const engine = useChat((s) => s.settings.engine);
  const agent = useChat((s) => s.settings.agentConfig);
  const canDelegate = useChat((s) => s.models.find((m) => m.name === model)?.supports_tools);
  const setSettings = useChat((s) => s.setSettings);
  const create = useChat((s) => s.createConversation);
  const reset = useChat((s) => s.resetContext);
  const { lookup, action, change, error } = useLookup(engine === "ollama" ? model : "", panel === "tools");
  const memory = lookup && t("lookup_" + lookup.state);
  const canPreload = ["idle", "released", "shared", "fallback"].includes(lookup?.state);
  const canRelease = ["locked", "locking", "pending", "fallback"].includes(lookup?.state);
  const empty = !lastId;
  const unavailable = empty || busy;
  const close = () => setPanel({});
  const clear = () => {
    if (!unavailable && window.confirm(t("resetConfirm"))) {
      close();
      reset();
    }
  };
  const showTools = () => setPanel({ panel: "tools" });
  const showAgents = () => setPanel({ panel: "agents" });
  const showFork = () => setPanel({ forkId: lastId });
  const agentStatus = t(agent?.enabled ? "on" : "off");
  const button = "flex items-center gap-1 rounded-lg px-1 py-1.5 hover:bg-ink-750 disabled:cursor-not-allowed disabled:text-gray-500 sm:px-2";
  const actions = [
    [Plus, t("newChat"), t("newChatHelp"), create],
    [GitFork, t("forkChat"), t("forkHelp"), showFork, unavailable],
    [Eraser, t("resetContext"), t("resetHelp"), clear, unavailable],
    [Bot, t("agents") + " · " + agentStatus, t("agentHelp"), showAgents],
  ];

  return (
    <div className="mx-auto mb-1 w-full max-w-3xl px-4 text-xs">
      <div role="group" aria-label={t("chatTools")} className="flex flex-wrap items-center gap-x-0.5 text-gray-300 sm:gap-x-1">
        <button onClick={showTools} aria-haspopup="dialog" className={button + " bg-emerald-500/10 font-medium text-emerald-300"}>
          <SlidersHorizontal size={14} />{t("chatTools")}
        </button>
        <button onClick={showFork} disabled={unavailable} aria-haspopup="dialog" className={button}>
          <GitFork size={14} className="hidden sm:block" />{t("forkChat")}
        </button>
        <button onClick={clear} disabled={unavailable} className={button}>
          <Eraser size={14} className="hidden sm:block" />{t("resetContext")}
        </button>
        <div className="flex items-center gap-x-0.5 sm:gap-x-1">
          <button onClick={showAgents} aria-haspopup="dialog" className={button}>
            <Bot size={14} className="hidden sm:block" />{t("agents")}
            <span className={agent?.enabled ? "text-emerald-300" : "text-gray-400"}>{agentStatus}</span>
          </button>
          <button onClick={() => compact()} disabled={!canCompact || !!compacting || busy || !model}
            title={t(canCompact ? "compactHint" : "compactTooShort")} className={button}>
            {compactingHere ? <Loader2 size={14} className="animate-spin" /> : <Combine size={14} className="hidden sm:block" />}
            {t(compactingHere ? "compacting" : "compact")}
          </button>
        </div>
        {canRelease && (
          <button onClick={showTools} title={memory} data-testid="lookup-badge"
            className={"ml-auto hidden items-center gap-1 rounded-lg px-2 py-1.5 tabular-nums hover:bg-ink-750 sm:flex " +
              (lookup.state === "fallback" ? "text-amber-300" : "text-emerald-300")}>
            <MemoryStick size={14} />RAM {lookup.state === "locked" ? gib(lookup.locked) : memory}
          </button>
        )}
      </div>

      {forkId && <ForkDialog msgId={forkId} close={close} />}
      {panel === "agents" && (
        <ToolsDialog title={t("agents")} close={close}>
          {canDelegate === false && <p className="text-amber-300">{t("imageToolUnavailable")}</p>}
          <AgentSettings value={agent} onChange={(agentConfig) => setSettings({ agentConfig })} />
        </ToolsDialog>
      )}
      {panel === "tools" && (
        <ToolsDialog title={t("chatTools")} close={close}>
          <div className="grid gap-2 sm:grid-cols-2">
            {actions.map(([Icon, label, description, action, disabled]) => (
              <button key={label} disabled={disabled} onClick={action}
                className="flex flex-col rounded-xl border border-ink-600 bg-ink-800 p-3 text-left enabled:hover:border-emerald-600 disabled:cursor-not-allowed disabled:opacity-60">
                <span className="flex w-full items-center gap-2 font-medium">
                  <Icon size={16} className="text-emerald-300" />{label}
                  {!disabled && <ChevronRight size={14} className="ml-auto text-gray-400" />}
                </span>
                <span className="mt-1 block text-xs leading-relaxed text-gray-400">{description}</span>
              </button>
            ))}
          </div>
          {unavailable && <p className="text-xs text-amber-200">{t(empty ? "toolsEmpty" : "toolsBusy")}</p>}
          {engine === "ollama" && lookup?.state !== "disabled" && (
            <div data-testid="lookup-status" className="rounded-xl bg-ink-900 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <MemoryStick size={16} />{t("lookupTitle")}
                <span role="status" className={"ml-auto tabular-nums " + (lookup?.state === "fallback" ? "text-amber-300" : "text-emerald-300")}>
                  {memory || t("loading")}{!!lookup?.total && " · " + gib(lookup.locked)}
                </span>
              </div>
              {!!lookup?.total && <progress aria-label={t("lookupTitle")} className="mt-2 block h-1 w-full accent-emerald-400"
                max={lookup.total} value={lookup.locked} />}
              <p className="mt-1.5 break-all text-xs text-gray-400">{model}</p>
              {lookup?.detail && <p className="mt-1 break-words text-xs text-amber-200">{lookup.detail}</p>}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button onClick={() => change("preload")} disabled={!!action || !canPreload}
                  className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500/15 px-2 py-2 text-xs font-medium text-emerald-300 enabled:hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50">
                  {action === "preload" ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                  {t("lookupPreload")}
                </button>
                <button onClick={() => change("release")} disabled={!!action || !canRelease}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-ink-600 px-2 py-2 text-xs font-medium text-gray-200 enabled:hover:bg-ink-750 disabled:cursor-not-allowed disabled:opacity-50">
                  {action === "release" ? <Loader2 size={14} className="animate-spin" /> : <LockOpen size={14} />}
                  {t("lookupRelease")}
                </button>
              </div>
              {error && <p role="alert" className="mt-2 break-words text-xs text-amber-200">{error}</p>}
              <p className="mt-2 text-xs leading-relaxed text-gray-400">{t("lookupHelp")}</p>
            </div>
          )}
          <div className="space-y-3">
            {[[MessagesSquare, "parallelHelp"], [MessageCircleQuestion, "askHelp"], [ListOrdered, "inputHelp"], [ArrowDown, "scrollHelp"]]
              .map(([Icon, key]) => (
                <p key={key} className="flex items-start gap-2 text-[13px] leading-relaxed text-gray-300">
                  <Icon size={15} className="mt-0.5 shrink-0 text-gray-400" />{t(key)}
                </p>
              ))}
          </div>
        </ToolsDialog>
      )}
    </div>
  );
}
