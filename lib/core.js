/**
 * Host-independent Core API for dsh-personal-context.
 * Safe to import from CLI tools, MCP servers, or any non-DSH runtime.
 */
import { PersonalContextService } from './service.js'

export { PersonalContextService }
export {
  AGENT_SECTIONS,
  DOC_VERSION,
  KINDS,
  KIND_LABELS,
  MASTER_SECTIONS,
  SENSITIVITIES,
  SENSITIVITY_LABELS,
  parseAgents,
  parseArchiveLog,
  parseIndex,
  parseLog,
  parseMaster,
} from './documents.js'
export { readText, readTextRetry } from './fsx.js'

/** Create a strictly read-only PersonalContextService instance (never initializes or writes). */
export function createReadOnlyService(options = {}) {
  return new PersonalContextService({ ...options, readOnly: true })
}
