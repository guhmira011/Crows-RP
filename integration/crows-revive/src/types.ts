/** Estado de vida do ator do ponto de vista do Revive System. */
export type ReviveActorState = "CONSCIOUS" | "DOWNED";

export interface ReviveConfig {
  /**
   * Fração do HP máximo (0-1) em que o jogador fica "preso" — nunca passa
   * disso. Aplicado via patch nativo (`minHealthPercentage`, ver
   * MpActor::SetPercentage no fork do SkyMP): o motor NUNCA mata o ator,
   * só trava o valor aí. Default 0.01 (1%).
   */
  downedHealthFraction: number;
  /**
   * Fração de HP (0-1) que o jogador recebe ao ENTRAR em downed — a "vida do
   * downed" que ele vê na própria barra de HP normal (tipo knocked-down do
   * Free Fire). Default 0.60 (60%).
   */
  downedStartFraction: number;
  /**
   * Quanto a vida do downed desce por segundo (fração 0-1/seg). Com o
   * default (0.01 = 1%/seg) e downedStartFraction=0.60, dá ~60s até bater no
   * clamp de novo sem ajuda — igual ao pedido original. Dano extra levado
   * enquanto downed (`downedDamageAccum`) desconta por cima disso.
   */
  downedDecayPerSecond: number;
  /** Segundos que o reanimador precisa segurar a interação (onActivate repetido) antes de completar. Default 3. */
  reviveHoldSeconds: number;
  /** Fração do HP máximo devolvida ao reanimar com sucesso (0-1). Default 0.25. */
  reviveHealthFraction: number;
  /**
   * Evento de animação (Debug.SendAnimationEvent) disparado ao entrar em DOWNED —
   * confirmado no jogo via console `player.sae BleedoutStart`.
   */
  downedAnimEvent: string;
  /** Evento de animação disparado ao sair de DOWNED (reanimado). Confirmado: `player.sae BleedoutStop`. */
  reviveAnimEvent: string;
  /** Evento tocado no reanimador ao iniciar o hold. Confirmado: `player.playidle IdleWarmHandsCrouched`. */
  reviverStartAnimEvent: string;
  /** Evento tocado no reanimador ao concluir (ou cancelar) a reanimação. Confirmado: `player.playidle IdleStop_Loose`. */
  reviverStopAnimEvent: string;
  /**
   * Intervalo (ms) do poll: varre onlinePlayers pra detectar quem bateu no
   * clamp de HP (entrada em downed) e varre bleedouts expirados. Default 300
   * — baixo o suficiente pra "entrar em downed" parecer instantâneo.
   */
  pollIntervalMs: number;
}

export const DEFAULT_REVIVE_CONFIG: ReviveConfig = {
  downedHealthFraction: 0.01,
  downedStartFraction: 0.6,
  downedDecayPerSecond: 0.01,
  reviveHoldSeconds: 3,
  reviveHealthFraction: 0.25,
  downedAnimEvent: "BleedoutStart",
  reviveAnimEvent: "BleedoutStop",
  reviverStartAnimEvent: "IdleWarmHandsCrouched",
  reviverStopAnimEvent: "IdleStop_Loose",
  pollIntervalMs: 300,
};

/** Argumento tipado exigido pelo callPapyrusFunction do SkyMP para Form/ESPM refs. */
export interface PapyrusFormArg {
  /** FormDesc no formato "hex:Plugin.esm" (sem prefixo 0x). */
  desc: string;
  type: "form" | "espm";
}

export type PapyrusArg = PapyrusFormArg | string | number | boolean | null;

/** Formato real da propriedade "percentages" (0-1 cada). Não existe "health" isolado. */
export interface SkyMpPercentages {
  health: number;
  magicka: number;
  stamina: number;
}

/** Subconjunto da API do SkyMP Platform usado pelo Revive System. */
export interface SkyMpReviveApi {
  get?: (formId: number, propertyName: string) => unknown;
  set?: (formId: number, propertyName: string, value: unknown) => void;
  getUserByActor?: (actorFormId: number) => number;
  sendCustomPacket?: (userId: number, jsonContent: string) => void;
  /** Converte um formId numérico no FormDesc "hex:Plugin.esm" exigido pelo callPapyrusFunction. */
  getDescFromId?: (formId: number) => string;
  /** Ponte nativa pra chamar Debug.SendAnimationEvent (não existe binding direto). */
  callPapyrusFunction?: (
    callType: "method" | "global",
    className: string,
    functionName: string,
    self: PapyrusFormArg | null,
    args: PapyrusArg[],
  ) => unknown;
  onActivate?: ((target: number, caster: number) => boolean | void) | null;
}

export interface ReviveNotification {
  event:
    | "revive_downed"
    | "revive_life_update"
    | "revive_completed"
    | "revive_bleedout_death"
    | "revive_progress";
  actorId: number;
  characterId?: string;
  reviverActorId?: number;
  secondsRemaining?: number;
  /** Presente em "revive_downed"/"revive_life_update" — pra desenhar a barra tipo Free Fire no HUD. */
  lifeRemaining?: number;
  lifeMax?: number;
}
