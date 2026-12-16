export type TaskKind = "classify" | "write_script" | "write_carousel" | "post_mortem" | "pick_news" | "plan_cortes" | "importar_estilo" | "plan_graficos" | "plan_apoyos" | "critico_graficos" | "nota_edicion" | "estudiar_referencia";

export interface Route {
  model: string;
  maxTurns: number;
  timeoutMs: number;
}

export type Routes = Record<TaskKind, Route>;
export type RouteOverrides = Partial<Record<TaskKind, Partial<Route>>>;

export const DEFAULT_ROUTES: Routes = {
  classify: { model: "haiku", maxTurns: 1, timeoutMs: 120_000 },
  write_script: { model: "sonnet", maxTurns: 1, timeoutMs: 120_000 },
  write_carousel: { model: "sonnet", maxTurns: 1, timeoutMs: 120_000 },
  post_mortem: { model: "sonnet", maxTurns: 1, timeoutMs: 120_000 },
  pick_news: { model: "sonnet", maxTurns: 1, timeoutMs: 120_000 },
  plan_cortes: { model: "sonnet", maxTurns: 1, timeoutMs: 180_000 },
  importar_estilo: { model: "sonnet", maxTurns: 1, timeoutMs: 180_000 },
  plan_graficos: { model: "sonnet", maxTurns: 1, timeoutMs: 180_000 },
  plan_apoyos: { model: "sonnet", maxTurns: 1, timeoutMs: 180_000 },
  critico_graficos: { model: "sonnet", maxTurns: 1, timeoutMs: 240_000 },
  nota_edicion: { model: "haiku", maxTurns: 1, timeoutMs: 120_000 },
  // Reads the contact sheets of a reference reel (several images) and writes its style card and the recording guide.
  estudiar_referencia: { model: "sonnet", maxTurns: 1, timeoutMs: 420_000 },
};

export function resolveRoute(task: TaskKind, overrides: RouteOverrides = {}): Route {
  return { ...DEFAULT_ROUTES[task], ...overrides[task] };
}
