// What AI agents are allowed to do in the app (see lib/agentApi.js). The
// owner decides this in Settings → AI agents; agents can read the grant
// but never change it. Stored under one key:
//   agent-access -> { enabled, allowCreate, editableArmyIds: [...] }
//
//   enabled          master switch. Off by default: no tools are offered
//                    to any agent until the owner turns this on.
//   allowCreate      agents may create new armies. An army an agent creates
//                    is added to editableArmyIds, so it can keep building it.
//   editableArmyIds  the only armies an agent may change. Every other army
//                    is read-only to agents.
//
// Owned units (My Units) are always read-only to agents: there is no
// setting that lets an agent add or remove them.

const KEY = "agent-access";

export const DEFAULT_AGENT_ACCESS = { enabled: false, allowCreate: true, editableArmyIds: [] };

function normalize(raw) {
  const a = raw && typeof raw === "object" ? raw : {};
  return {
    enabled: a.enabled === true,
    allowCreate: a.allowCreate !== false,
    editableArmyIds: Array.isArray(a.editableArmyIds) ? [...new Set(a.editableArmyIds.filter((id) => typeof id === "string"))] : [],
  };
}

export async function loadAgentAccess() {
  try {
    const res = await window.storage.get(KEY);
    return normalize(res && res.value ? JSON.parse(res.value) : null);
  } catch {
    return normalize(null);
  }
}

export async function saveAgentAccess(access) {
  const next = normalize(access);
  await window.storage.set(KEY, JSON.stringify(next));
  return next;
}

export function canAgentEditArmy(access, armyId) {
  return !!access?.enabled && (access.editableArmyIds || []).includes(armyId);
}

// Used when an army is deleted in the app, so a stale grant can't carry
// over to anything.
export async function forgetArmyGrant(armyId) {
  const access = await loadAgentAccess();
  if (!access.editableArmyIds.includes(armyId)) return access;
  return saveAgentAccess({ ...access, editableArmyIds: access.editableArmyIds.filter((id) => id !== armyId) });
}
