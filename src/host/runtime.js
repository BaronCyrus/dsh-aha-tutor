// The host row publishes its services here; the teacher preset's tool plugin
// (a separate loader row) reads them. A global symbol keeps this working even
// if the two entries ever load separate copies of this module.

const KEY = Symbol.for('dsh-aha-tutor.runtime')

// DSH loads the two entries apart and may renew one without the other: the
// tools note which version they are from (see host/plugin-version.js).
const AGENT_VERSION = Symbol.for('dsh-aha-tutor.agent-version')

export function noteAgentVersion(version) {
  globalThis[AGENT_VERSION] = version
}

/** The version of the preset's tools DSH runs; undefined until a conversation has loaded them. */
export function agentVersion() {
  return globalThis[AGENT_VERSION]
}

export function publishRuntime(runtime) {
  globalThis[KEY] = runtime
  return () => {
    if (globalThis[KEY] === runtime) delete globalThis[KEY]
  }
}

export function getRuntime() {
  const runtime = globalThis[KEY]
  if (!runtime) throw new Error('Aha Tutor is still starting. Try again in a moment.')
  return runtime
}
