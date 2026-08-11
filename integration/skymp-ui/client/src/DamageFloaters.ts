/**
 * Floating damage — createText + setTextRefr.
 *
 * SkyMP remotos: Health local ≈ 1e6; sync por %. Dano real do server =
 * Δ% × props.health (CreateActor / worldModel), NÃO getBaseActorValue do form.
 */
import type { SkyrimPlatformApi, SkyrimPlatformActor } from "./types";

const HEAD_NODE = "NPC Head [Head]";
const FLOAT_MS = 1100;
const SAMPLE_FRAMES = 20;
const MAX_ACTIVE = 24;
const LOCAL_PLAYER = 0x14;
const MAX_DISPLAY_DAMAGE = 5000;
const MIN_DAMAGE = 3; // ignora ruído de regen/sync (−1)
const MIN_PCT_OUT = 0.002;
const MIN_PCT_IN = 0.008; // incoming sem HitEvent: mais estrito
const DEDUP_MS = 380;
const COALESCE_MS = 220;

type Rgba = [number, number, number, number];

type HealthSnap = {
  pct: number;
  /** Escala server-side (props.health) ou fallback local. */
  scale: number;
};

type PendingSample = {
  formId: number;
  baseline: HealthSnap;
  kind: "out";
  sneak: boolean;
  framesLeft: number;
  spawned: boolean;
};

type ActiveFloater = {
  textId: number;
  bornAt: number;
  color: Rgba;
};

type DedupKey = string;

function asActor(sp: SkyrimPlatformApi, refr: unknown): SkyrimPlatformActor | null {
  if (!refr || typeof refr !== "object") return null;
  try {
    const actor =
      typeof sp.Actor?.from === "function" ? sp.Actor.from(refr) : (refr as SkyrimPlatformActor);
    if (!actor || typeof actor.getActorValue !== "function") return null;
    return actor;
  } catch {
    return null;
  }
}

function getPlayerFormId(sp: SkyrimPlatformApi): number {
  try {
    const id = sp.Game?.getPlayer?.()?.getFormID?.();
    if (typeof id === "number" && id > 0) return id;
  } catch {
    /* ignore */
  }
  return LOCAL_PLAYER;
}

function isLocalPlayer(formId: number, playerId: number): boolean {
  return formId === playerId || formId === LOCAL_PLAYER;
}

/**
 * Base de vida autoritativa do SkyMP (CreateActor props.health),
 * a mesma usada em damage/baseHealth no servidor.
 */
function lookupServerHealthScale(sp: SkyrimPlatformApi, localFormId: number): number | null {
  try {
    const storage = (sp as { storage?: Record<string, unknown> }).storage;
    if (!storage || typeof storage !== "object") return null;

    const world = storage["worldModel"] as
      | {
          forms?: Array<{ refrId?: number; health?: number } | undefined | null>;
          playerCharacterFormIdx?: number;
          playerCharacterRefrId?: number;
        }
      | undefined;
    if (!world || !Array.isArray(world.forms)) return null;

    const pick = (h: unknown): number | null =>
      typeof h === "number" && h > 1 && h < 100000 ? h : null;

    if (isLocalPlayer(localFormId, LOCAL_PLAYER)) {
      const idx = world.playerCharacterFormIdx;
      if (typeof idx === "number" && idx >= 0) {
        const s = pick(world.forms[idx]?.health);
        if (s != null) return s;
      }
    }

    let remoteId = localFormId;
    const view = storage["view"] as
      | { getRemoteRefrId?: (id: number) => number }
      | undefined;
    if (localFormId >= 0xff000000 && typeof view?.getRemoteRefrId === "function") {
      const rid = Number(view.getRemoteRefrId(localFormId)) || 0;
      if (rid > 0) {
        remoteId = rid >= 0x100000000 ? rid - 0x100000000 : rid;
      }
    }

    const normalize = (id: number) => (id >= 0x100000000 ? id - 0x100000000 : id);

    for (const f of world.forms) {
      if (!f || typeof f.refrId !== "number") continue;
      const rid = normalize(f.refrId);
      if (rid === remoteId || rid === localFormId || f.refrId === localFormId) {
        const s = pick(f.health);
        if (s != null) return s;
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}

function readHealth(sp: SkyrimPlatformApi, actor: SkyrimPlatformActor, formId: number): HealthSnap | null {
  try {
    let pct: number;
    if (typeof actor.getActorValuePercentage === "function") {
      pct = Number(actor.getActorValuePercentage("Health"));
    } else {
      const cur = Number(actor.getActorValue("Health"));
      const max = Number(actor.getActorValueMax("Health"));
      if (!(max > 0) || !Number.isFinite(cur)) return null;
      pct = cur / max;
    }
    if (!Number.isFinite(pct)) return null;

    let scale = lookupServerHealthScale(sp, formId);
    if (scale == null) {
      const maxAv = Number(actor.getActorValueMax?.("Health") ?? 0);
      const base = Number(actor.getBaseActorValue?.("Health") ?? 0);
      // Pool immortal SkyMP (~1e6): nunca usar como escala.
      if (maxAv > 1 && maxAv < 100000) scale = maxAv;
      else if (base > 1 && base < 100000) scale = base;
      else scale = 100;
    }

    return { pct, scale };
  } catch {
    return null;
  }
}

function damageFromDelta(
  before: HealthSnap,
  after: HealthSnap,
  minPct: number,
): number | null {
  const dPct = before.pct - after.pct;
  if (!(dPct >= minPct)) return null;
  const scale = Math.max(1, before.scale || after.scale || 100);
  const amount = Math.round(Math.min(dPct, 1.05) * scale);
  if (amount < MIN_DAMAGE || amount > MAX_DISPLAY_DAMAGE) return null;
  return amount;
}

export class DamageFloaters {
  private pending: PendingSample[] = [];
  private active: ActiveFloater[] = [];
  private stackBias = new Map<number, number>();
  private lastSnap = new Map<number, HealthSnap>();
  private lastShown = new Map<DedupKey, { at: number; amount: number }>();
  /** Acumula dano incoming numa janela curta → um único floater. */
  private inBucket: { formId: number; total: number; openAt: number } | null = null;
  private scaleCache = new Map<number, number>();

  constructor(
    private readonly sp: SkyrimPlatformApi,
    private readonly log: (msg: string) => void = () => undefined,
  ) {}

  start(): void {
    if (typeof this.sp.createText !== "function" || typeof this.sp.setTextRefr !== "function") {
      this.log("DamageFloaters: createText/setTextRefr indisponível — desativado");
      return;
    }

    try {
      this.sp.setTextsVisibility?.("on");
    } catch {
      /* ignore */
    }

    // Só saída via HitEvent. Incoming = watch de % (ChangeValues), sem duplicar.
    this.sp.on("hit", (raw) => {
      try {
        this.onHitOutgoing(raw);
      } catch (err) {
        this.log(`hit erro: ${err instanceof Error ? err.message : String(err)}`);
      }
    });

    this.sp.on("update", () => {
      try {
        this.onUpdate();
      } catch {
        /* ignore */
      }
    });

    this.log("DamageFloaters ativo (scale=worldModel.health)");
  }

  private resolveScale(formId: number, snap: HealthSnap): number {
    const cached = this.scaleCache.get(formId);
    if (cached != null) return cached;
    const fromModel = lookupServerHealthScale(this.sp, formId);
    const scale = fromModel ?? snap.scale;
    this.scaleCache.set(formId, scale);
    return scale;
  }

  private onHitOutgoing(raw: unknown): void {
    if (!raw || typeof raw !== "object") return;
    const ev = raw as {
      target?: unknown;
      aggressor?: unknown;
      isSneakAttack?: boolean;
      isHitBlocked?: boolean;
    };
    if (ev.isHitBlocked) return;

    const playerId = getPlayerFormId(this.sp);
    const target = asActor(this.sp, ev.target);
    const aggressor = asActor(this.sp, ev.aggressor);
    if (!target || typeof target.getFormID !== "function") return;

    const targetId = target.getFormID!();
    const aggId = aggressor?.getFormID?.() ?? 0;
    if (!isLocalPlayer(aggId, playerId) || isLocalPlayer(targetId, playerId)) return;

    const nowSnap = readHealth(this.sp, target, targetId);
    if (!nowSnap) return;

    const scale = this.resolveScale(targetId, nowSnap);
    nowSnap.scale = scale;

    const prev = this.lastSnap.get(targetId);
    const baseline: HealthSnap =
      prev && prev.pct >= nowSnap.pct - 0.0001
        ? { pct: prev.pct, scale }
        : { pct: nowSnap.pct, scale };

    // Evita pending duplicado no mesmo alvo.
    this.pending = this.pending.filter((p) => p.formId !== targetId);
    this.pending.push({
      formId: targetId,
      baseline,
      kind: "out",
      sneak: Boolean(ev.isSneakAttack),
      framesLeft: SAMPLE_FRAMES,
      spawned: false,
    });

    const immediate = damageFromDelta(baseline, nowSnap, MIN_PCT_OUT);
    if (immediate != null) {
      const now =
        typeof performance !== "undefined" ? performance.now() : Date.now();
      if (this.trySpawn(targetId, immediate, "out", Boolean(ev.isSneakAttack), now)) {
        this.pending[this.pending.length - 1].spawned = true;
        this.lastSnap.set(targetId, nowSnap);
      }
    }
  }

  private remember(formId: number, actor: SkyrimPlatformActor): void {
    const snap = readHealth(this.sp, actor, formId);
    if (!snap) return;
    snap.scale = this.resolveScale(formId, snap);
    this.lastSnap.set(formId, snap);
  }

  private sampleTargets(): void {
    try {
      const player = this.sp.Game?.getPlayer?.();
      if (!player) return;
      if (typeof player.getCombatTarget === "function") {
        const ct = asActor(this.sp, player.getCombatTarget());
        const id = ct?.getFormID?.();
        if (ct && typeof id === "number") this.remember(id, ct);
      }
    } catch {
      /* ignore */
    }
    try {
      const xref = asActor(this.sp, this.sp.Game?.getCurrentCrosshairRef?.());
      const id = xref?.getFormID?.();
      if (xref && typeof id === "number") this.remember(id, xref);
    } catch {
      /* ignore */
    }
  }

  /** Incoming: só Δ% do player (sem HitEvent). Coalesce + limiar alto. */
  private watchIncoming(now: number): void {
    const player = this.sp.Game?.getPlayer?.();
    if (!player) return;
    const pid = getPlayerFormId(this.sp);
    const snap = readHealth(this.sp, player, LOCAL_PLAYER);
    if (!snap) return;
    snap.scale = this.resolveScale(LOCAL_PLAYER, snap);

    const prev = this.lastSnap.get(pid) ?? this.lastSnap.get(LOCAL_PLAYER);
    if (prev) {
      // Regen / correção de sync: % sobe → limpa bucket, sem floater.
      if (snap.pct > prev.pct + 0.001) {
        this.inBucket = null;
      } else {
        const amount = damageFromDelta(
          { pct: prev.pct, scale: snap.scale },
          snap,
          MIN_PCT_IN,
        );
        if (amount != null) {
          if (!this.inBucket || now - this.inBucket.openAt > COALESCE_MS) {
            this.flushIncomingBucket(now);
            this.inBucket = { formId: LOCAL_PLAYER, total: amount, openAt: now };
          } else {
            this.inBucket.total += amount;
          }
        }
      }
    }

    if (this.inBucket && now - this.inBucket.openAt >= COALESCE_MS) {
      this.flushIncomingBucket(now);
    }

    this.lastSnap.set(pid, snap);
    this.lastSnap.set(LOCAL_PLAYER, snap);
  }

  private flushIncomingBucket(now: number): void {
    if (!this.inBucket) return;
    const { formId, total } = this.inBucket;
    this.inBucket = null;
    if (total >= MIN_DAMAGE) {
      this.trySpawn(formId, Math.round(total), "in", false, now);
    }
  }

  private onUpdate(): void {
    const now =
      typeof performance !== "undefined" ? performance.now() : Date.now();

    this.watchIncoming(now);
    this.sampleTargets();

    if (this.pending.length > 0) {
      const next: PendingSample[] = [];
      for (const p of this.pending) {
        if (p.spawned) continue;
        const actor = this.resolveActorByFormId(p.formId);
        if (!actor) {
          p.framesLeft -= 1;
          if (p.framesLeft > 0) next.push(p);
          continue;
        }
        const snap = readHealth(this.sp, actor, p.formId);
        if (!snap) {
          p.framesLeft -= 1;
          if (p.framesLeft > 0) next.push(p);
          continue;
        }
        snap.scale = p.baseline.scale || this.resolveScale(p.formId, snap);
        this.lastSnap.set(p.formId, snap);
        const amount = damageFromDelta(p.baseline, snap, MIN_PCT_OUT);
        if (amount != null) {
          this.trySpawn(p.formId, amount, "out", p.sneak, now);
          continue;
        }
        p.framesLeft -= 1;
        if (p.framesLeft > 0) next.push(p);
      }
      this.pending = next;
    }

    const remain: ActiveFloater[] = [];
    for (const f of this.active) {
      const age = now - f.bornAt;
      if (age >= FLOAT_MS) {
        this.destroy(f.textId);
        continue;
      }
      const t = age / FLOAT_MS;
      const rise = t * 52;
      const alpha = Math.max(0, 1 - t * t);
      try {
        this.sp.setTextRefrScreenOffset?.(f.textId, [0, -rise]);
        this.sp.setTextColor?.(f.textId, [
          f.color[0],
          f.color[1],
          f.color[2],
          alpha * f.color[3],
        ]);
      } catch {
        /* ignore */
      }
      remain.push(f);
    }
    this.active = remain;
  }

  private resolveActorByFormId(formId: number): SkyrimPlatformActor | null {
    try {
      if (isLocalPlayer(formId, getPlayerFormId(this.sp))) {
        return this.sp.Game?.getPlayer?.() ?? null;
      }
      return asActor(this.sp, this.sp.Game?.getFormEx?.(formId));
    } catch {
      return null;
    }
  }

  private trySpawn(
    formId: number,
    amount: number,
    kind: "out" | "in",
    sneak: boolean,
    now: number,
  ): boolean {
    if (amount < MIN_DAMAGE || amount > MAX_DISPLAY_DAMAGE) return false;

    const key: DedupKey = `${kind}:${isLocalPlayer(formId, getPlayerFormId(this.sp)) ? LOCAL_PLAYER : formId}`;
    const prev = this.lastShown.get(key);
    if (prev && now - prev.at < DEDUP_MS) {
      // Mesma janela: se o novo valor é bem maior, atualiza visual; senão ignora duplicata.
      if (amount <= prev.amount * 1.15) return false;
    }

    this.spawnFloater(formId, amount, kind, sneak, now);
    this.lastShown.set(key, { at: now, amount });
    return true;
  }

  private spawnFloater(
    formId: number,
    amount: number,
    kind: "out" | "in",
    sneak: boolean,
    now: number,
  ): void {
    if (typeof this.sp.createText !== "function" || typeof this.sp.setTextRefr !== "function") {
      return;
    }

    while (this.active.length >= MAX_ACTIVE) {
      const old = this.active.shift();
      if (old) this.destroy(old.textId);
    }

    const bias = (this.stackBias.get(formId) ?? 0) % 5;
    this.stackBias.set(formId, bias + 1);

    const color: Rgba =
      kind === "in"
        ? [1, 0.22, 0.22, 0.95]
        : sneak
          ? [1, 0.92, 0.25, 0.95]
          : [1, 0.72, 0.2, 0.95];

    const label = kind === "in" ? `-${amount}` : `${amount}`;
    let textId: number;
    try {
      textId = this.sp.createText(0, 0, label, color);
      this.sp.setTextSize?.(textId, kind === "in" ? 0.55 : sneak ? 0.65 : 0.58);
      this.sp.setTextOrigin?.(textId, [0.5, 0.5]);
      this.sp.setTextDepth?.(textId, 0);
      const refrId = isLocalPlayer(formId, getPlayerFormId(this.sp)) ? LOCAL_PLAYER : formId;
      this.sp.setTextRefr(textId, refrId);
      this.sp.setTextRefrNode?.(textId, HEAD_NODE);
      this.sp.setTextRefrOffset?.(textId, [(bias - 2) * 8, 0, kind === "in" ? 42 : 36 + bias * 4]);
    } catch (err) {
      this.log(`spawn floater falhou: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }

    this.active.push({ textId, bornAt: now, color });
  }

  private destroy(textId: number): void {
    try {
      this.sp.destroyText?.(textId);
    } catch {
      /* ignore */
    }
  }
}
