import type {
  HudConnectionChanged,
  HudEconomyChanged,
  HudIdentityChanged,
  HudVitalsChanged,
  PlayerHudState,
  UiNotification,
} from "../../shared/HudPayloads";
import {
  validateHudConnection,
  validateHudEconomy,
  validateHudIdentity,
  validateHudVitals,
  validateNotification,
  validatePing,
} from "../../shared/schemas";

export type PacketValidation =
  | { ok: true; value: unknown }
  | { ok: false; error: string };

/**
 * Valida pacotes inbound do cliente.
 * Rejeita tentativas de alterar ouro/nível/profissão/facção pelo cliente.
 */
export class HudPacketValidator {
  /** Pacotes que o cliente PODE enviar. */
  static allowClientPacket(type: string): boolean {
    return (
      type === "hud:requestState" ||
      type === "hud:ping" ||
      type === "ui:ready"
    );
  }

  /** Rejeita mutações autoritativas vindas do cliente. */
  static rejectAuthoritativeClientMutation(type: string, content: Record<string, unknown>): PacketValidation {
    if (
      type === "hud:economy:update" ||
      type === "hud:identity:update" ||
      type === "hud:init"
    ) {
      return { ok: false, error: "client_authoritative_mutation_forbidden" };
    }
    if (type === "hud:vitals:update") {
      // v1: cliente pode enviar hint de health; servidor decide se aplica (clamp).
      const v = validateHudVitals(content);
      if (!v.ok) return { ok: false, error: v.error };
      // Ignorar hunger do cliente se enviado
      const { health, maxHealth } = v.value;
      return { ok: true, value: { health, maxHealth } };
    }
    return { ok: true, value: content };
  }

  static ping(content: unknown): PacketValidation {
    const v = validatePing(content);
    return v.ok ? { ok: true, value: v.value } : { ok: false, error: v.error };
  }

  static identity(content: unknown): PacketValidation {
    const v = validateHudIdentity(content);
    return v.ok ? { ok: true, value: v.value } : { ok: false, error: v.error };
  }

  static vitals(content: unknown): PacketValidation {
    const v = validateHudVitals(content);
    return v.ok ? { ok: true, value: v.value } : { ok: false, error: v.error };
  }

  static economy(content: unknown): PacketValidation {
    const v = validateHudEconomy(content);
    return v.ok ? { ok: true, value: v.value } : { ok: false, error: v.error };
  }

  static connection(content: unknown): PacketValidation {
    const v = validateHudConnection(content);
    return v.ok ? { ok: true, value: v.value } : { ok: false, error: v.error };
  }

  static notification(content: unknown): PacketValidation {
    const v = validateNotification(content);
    return v.ok ? { ok: true, value: v.value } : { ok: false, error: v.error };
  }
}

export type {
  HudConnectionChanged,
  HudEconomyChanged,
  HudIdentityChanged,
  HudVitalsChanged,
  PlayerHudState,
  UiNotification,
};
