import { ApiError } from "../api/client";

export interface FriendlyError {
  title: string;
  advice: string;
  /** Empty when the error was already written for the user. */
  detail: string;
  /** False where the identical request would fail identically. */
  retryable: boolean;
}

export type FailedAction = "generate" | "expand" | "open" | "export";

const TITLES: Record<FailedAction, string> = {
  generate: "Não foi possível gerar o mapa",
  expand: "Não foi possível expandir a grade",
  open: "Não foi possível abrir o projeto",
  export: "Não foi possível exportar",
};

/** By substring, since most bodies interpolate a value. */
const ADVICE_RULES: { match: RegExp; advice: string }[] = [
  {
    match: /too many cells/,
    advice: "A grade tem células demais. Reduza a largura ou a altura.",
  },
  {
    match: /is adjacent to incompatible neighbor/,
    advice:
      "A geração produziu biomas vizinhos incompatíveis e não conseguiu corrigir. Tente outra semente.",
  },
  {
    match: /has no biome assigned/,
    advice:
      "A geração terminou com células sem bioma. Tente outra semente.",
  },
  {
    match: /invalid request body|failed to read request body/,
    advice: "O servidor recusou os dados enviados. Recarregar a página costuma resolver.",
  },
];

/** Non-API errors (readProjectFile's) are already written for the user. */
export function friendlyError(e: unknown, action: FailedAction): FriendlyError {
  const title = TITLES[action];

  if (!(e instanceof ApiError)) {
    return {
      title,
      advice: e instanceof Error ? e.message : String(e),
      detail: "",
      retryable: false,
    };
  }

  if (e.isNetworkFailure) {
    return {
      title: "Sem conexão com o servidor",
      advice:
        "Não foi possível falar com o backend. Verifique se ele está rodando e tente de novo.",
      detail: e.message,
      retryable: true,
    };
  }

  const rule = ADVICE_RULES.find((r) => r.match.test(e.detail));
  if (rule) {
    // 400 is the request itself; 5xx and 422 (failed on this seed) may pass.
    return { title, advice: rule.advice, detail: e.message, retryable: e.status !== 400 };
  }

  if (e.status !== undefined && e.status >= 500) {
    return {
      title,
      advice: "O servidor encontrou um erro inesperado. Tente de novo.",
      detail: e.message,
      retryable: true,
    };
  }

  return {
    title,
    advice: "O servidor recusou a requisição.",
    detail: e.message,
    retryable: e.status !== 400,
  };
}
