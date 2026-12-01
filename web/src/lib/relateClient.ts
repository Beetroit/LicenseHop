import type {
  AuditGraphPayload,
  CaseStudyRow,
  CaseStudyTab,
  CypherResult,
  KpiStats,
  LiveSubgraphInput,
  SearchHit,
  WorkerProgressEvent,
  WorkerResponse,
} from "../types/graph";

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

export class RelateWasmClient {
  private worker: Worker;
  private nextId = 0;
  private pending = new Map<number, PendingCall>();
  private progressHandler: ((evt: WorkerProgressEvent) => void) | null = null;

  constructor() {
    this.worker = new Worker(
      new URL("../worker/relate.worker.ts", import.meta.url),
      { type: "module" },
    );
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if ("type" in msg) {
        this.progressHandler?.(msg);
        return;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(msg.data);
      } else {
        entry.reject(new Error(msg.error));
      }
    };
    this.worker.onerror = (err) => {
      const error = new Error(err.message || "Relate WASM worker crashed");
      for (const [, pending] of this.pending) {
        pending.reject(error);
      }
      this.pending.clear();
    };
  }

  onProgress(handler: (evt: WorkerProgressEvent) => void): void {
    this.progressHandler = handler;
  }

  private call<T>(payload: Record<string, unknown>): Promise<T> {
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      this.worker.postMessage({ ...payload, id });
    });
  }

  init(): Promise<KpiStats> {
    const baseUrl = new URL("./", window.location.href).href;
    return this.call<KpiStats>({ action: "init", baseUrl });
  }

  listCaseStudies(tab: CaseStudyTab): Promise<{
    rows: CaseStudyRow[];
    cypher: string;
    elapsedMs: number;
  }> {
    return this.call({ action: "listCaseStudies", tab });
  }

  searchModels(
    query: string,
    limit = 15,
  ): Promise<{ hits: SearchHit[]; cypher: string; elapsedMs: number }> {
    return this.call({ action: "searchModels", query, limit });
  }

  auditGraph(modelId: string): Promise<AuditGraphPayload> {
    return this.call({ action: "auditGraph", modelId });
  }

  runCypher(
    statement: string,
    params: Record<string, unknown> | null = null,
  ): Promise<CypherResult> {
    return this.call({ action: "runCypher", statement, params });
  }

  ingestLiveSubgraph(
    payload: LiveSubgraphInput,
  ): Promise<{ stats: KpiStats; audit: AuditGraphPayload }> {
    return this.call({ action: "ingestLiveSubgraph", payload });
  }

  terminate(): void {
    this.worker.terminate();
    this.pending.clear();
  }
}
