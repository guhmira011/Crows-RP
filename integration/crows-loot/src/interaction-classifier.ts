import {
  InteractionType,
  ReferenceOrigin,
  isItemRecordType,
} from "./interaction-types";

export interface ClassifyInput {
  /** formId da referência ativada/origem. */
  referenceId: number;
  /** MpActor | MpObjectReference */
  refrType?: string | null;
  /** Tipo ESPM do base object (WEAP, CONT, FLOR, …). */
  baseRecordType?: string | null;
  /** Editor ID do base object. */
  editorId?: string | null;
  /** true se actor morto. */
  isDead?: boolean | null;
  /** Origem metadata server-side. */
  origin?: ReferenceOrigin | null;
  /** formId >= 0xff000000. */
  isDynamicRef?: boolean;
  miningEditorIdPatterns?: string[];
}

export interface ClassifyResult {
  interactionType: InteractionType;
  origin: ReferenceOrigin;
  baseRecordType: string | null;
}

const DYNAMIC_THRESHOLD = 0xff000000;

export function isDynamicFormId(formId: number): boolean {
  return Number(formId) >= DYNAMIC_THRESHOLD;
}

function matchesMining(editorId: string | null | undefined, patterns: string[]): boolean {
  if (!editorId) return false;
  const lower = editorId.toLowerCase();
  return patterns.some((p) => p && lower.includes(String(p).toLowerCase()));
}

/**
 * Classifica uma referência / interação sem efeitos colaterais.
 * Preferência: metadata de origem > tipo actor/morte > tipo ESPM > heurísticas.
 */
export function classifyInteraction(input: ClassifyInput): ClassifyResult {
  const baseRecordType = input.baseRecordType
    ? String(input.baseRecordType).toUpperCase()
    : null;
  const patterns = input.miningEditorIdPatterns || [];
  const isDynamic =
    input.isDynamicRef != null
      ? Boolean(input.isDynamicRef)
      : isDynamicFormId(input.referenceId);

  let origin = input.origin || ReferenceOrigin.Unknown;
  if (origin === ReferenceOrigin.Unknown) {
    if (!isDynamic) {
      origin = ReferenceOrigin.VanillaWorldItem;
    } else if (input.origin == null) {
      // Dinâmico sem metadata: no SkyMP, DropItem cria refs 0xff*.
      origin = ReferenceOrigin.PlayerDroppedItem;
    }
  }

  if (origin === ReferenceOrigin.ServerSpawnedItem) {
    return {
      interactionType: InteractionType.ServerSpawned,
      origin,
      baseRecordType,
    };
  }

  if (origin === ReferenceOrigin.PlayerDroppedItem && isItemRecordType(baseRecordType)) {
    return {
      interactionType: InteractionType.PlayerDrop,
      origin,
      baseRecordType,
    };
  }

  const refrType = input.refrType || "";
  if (refrType === "MpActor" || baseRecordType === "NPC_" || baseRecordType === "ACHR") {
    if (input.isDead === true) {
      return {
        interactionType: InteractionType.Corpse,
        origin,
        baseRecordType: baseRecordType || "NPC_",
      };
    }
    return {
      interactionType: InteractionType.Actor,
      origin,
      baseRecordType: baseRecordType || "NPC_",
    };
  }

  if (baseRecordType === "CONT") {
    return { interactionType: InteractionType.Container, origin, baseRecordType };
  }
  if (baseRecordType === "DOOR") {
    return { interactionType: InteractionType.Door, origin, baseRecordType };
  }
  if (baseRecordType === "FURN") {
    return { interactionType: InteractionType.Furniture, origin, baseRecordType };
  }
  if (baseRecordType === "FLOR" || baseRecordType === "TREE") {
    return { interactionType: InteractionType.Harvest, origin, baseRecordType };
  }
  if (
    baseRecordType === "ACTI" &&
    matchesMining(input.editorId, patterns)
  ) {
    return { interactionType: InteractionType.Mining, origin, baseRecordType };
  }
  if (isItemRecordType(baseRecordType)) {
    if (origin === ReferenceOrigin.PlayerDroppedItem) {
      return { interactionType: InteractionType.PlayerDrop, origin, baseRecordType };
    }
    return { interactionType: InteractionType.WorldPickup, origin, baseRecordType };
  }

  // Dynamic item sem tipo ESPM resolvido (ex.: lookup falhou): tratar como pickup/drop.
  if (isDynamic && !baseRecordType) {
    if (origin === ReferenceOrigin.PlayerDroppedItem) {
      return {
        interactionType: InteractionType.PlayerDrop,
        origin,
        baseRecordType: null,
      };
    }
    return {
      interactionType: InteractionType.WorldPickup,
      origin,
      baseRecordType: null,
    };
  }

  return { interactionType: InteractionType.Other, origin, baseRecordType };
}
