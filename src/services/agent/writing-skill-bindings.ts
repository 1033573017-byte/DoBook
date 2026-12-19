import { CANONICAL_PROJECT_DIRECTORY } from '../../shared/project-format'
import type { ProjectSessionContext } from '../../shared/ipc-channels'
import type { WritingLanguage } from '../../shared/writing-language'
import {
  WRITING_SKILL_STAGES,
  type WritingSkillSource,
  type WritingSkillStage,
} from '../../shared/writing-skills'
import { ipc } from '../ipc-client'
import { skillRegistry } from './skill-registry'
import { currentInterfaceLocale } from '../../stores/locale-store'
import { workflowMainProcessError } from '../workflows/workflow-project-session'
import { authorError, resultFailure } from '../../i18n/app-errors'
import { authorOwned, note } from '../../shared/failure'

export type WritingSkillBindingsMap = Partial<Record<WritingSkillStage, string[]>>

interface WritingSkillBindingFile {
  version: 1
  bindings: WritingSkillBindingsMap
}

export interface FrozenWritingSkill {
  readonly skillId: string
  readonly name: string
  readonly stage: WritingSkillStage
  readonly source: WritingSkillSource
  readonly writingLanguage: WritingLanguage
  readonly content: string
  readonly utf8Bytes: number
}

export type FrozenWritingSkillSnapshot = Readonly<Partial<Record<WritingSkillStage, FrozenWritingSkill>>>

const SKILL_ID_RE = /^(?:builtin|user|project):[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const EMPTY_BINDINGS: WritingSkillBindingFile = { version: 1, bindings: {} }

export function getStageSkillIds(
  bindings: Partial<Record<WritingSkillStage, string | string[] | undefined>>,
  stage: WritingSkillStage,
): string[] {
  const raw = bindings[stage]
  if (!raw) return []
  return Array.isArray(raw) ? raw : [raw]
}

function bindingPath(projectPath: string): string {
  return `${projectPath.replace(/[\\/]$/, '')}/${CANONICAL_PROJECT_DIRECTORY}/writing-skills.json`
}

function parseBindings(value: unknown): WritingSkillBindingFile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw authorError(currentInterfaceLocale(), { note: note('写作 Skill 绑定文件已损坏', 'The writing Skill binding file is damaged.', '執筆スキルの割り当てファイルが壊れています。') })
  }
  const candidate = value as { version?: unknown; bindings?: unknown }
  if (candidate.version !== 1 || !candidate.bindings || typeof candidate.bindings !== 'object' || Array.isArray(candidate.bindings)) {
    throw authorError(currentInterfaceLocale(), { note: note('写作 Skill 绑定文件已损坏', 'The writing Skill binding file is damaged.', '執筆スキルの割り当てファイルが壊れています。') })
  }
  const bindings: WritingSkillBindingsMap = {}
  for (const stage of WRITING_SKILL_STAGES) {
    const raw = (candidate.bindings as Record<string, unknown>)[stage]
    if (raw === undefined) continue
    const list = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : null
    if (!list) {
      throw authorError(currentInterfaceLocale(), { note: note('写作 Skill 绑定无效：{stage}', 'Invalid writing Skill binding: {stage}', '{stage} の執筆スキルの割り当てが無効です。', { stage: authorOwned(stage) }) })
    }
    const deduped: string[] = []
    for (const skillId of list) {
      if (typeof skillId !== 'string' || !SKILL_ID_RE.test(skillId)) {
        throw authorError(currentInterfaceLocale(), { note: note('写作 Skill 绑定无效：{stage}', 'Invalid writing Skill binding: {stage}', '{stage} の執筆スキルの割り当てが無効です。', { stage: authorOwned(stage) }) })
      }
      if (!deduped.includes(skillId)) deduped.push(skillId)
    }
    if (deduped.length > 0) bindings[stage] = deduped
  }
  return { version: 1, bindings }
}

export async function loadWritingSkillBindings(
  projectSession: ProjectSessionContext,
): Promise<WritingSkillBindingFile> {
  const path = bindingPath(projectSession.projectPath)
  let exists: boolean
  try {
    exists = await ipc.invokeWithProjectSession(
      projectSession,
      'fs:check-exists',
      path,
      projectSession.projectPath,
    )
  } catch (error) {
    if (error instanceof ReferenceError && error.message === 'window is not defined') {
      return EMPTY_BINDINGS
    }
    throw error
  }
  if (!exists) return EMPTY_BINDINGS
  const result = await ipc.invokeWithProjectSession(
    projectSession,
    'fs:read-file',
    path,
    projectSession.projectPath,
  )
  if (!result.success) {
    throw workflowMainProcessError(currentInterfaceLocale(), resultFailure(result), '无法读取写作 Skill 绑定', 'Could not read the writing Skill bindings.', '執筆スキルの割り当てを読み込めませんでした。')
  }
  try {
    return parseBindings(JSON.parse(result.content))
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw authorError(currentInterfaceLocale(), { note: note('写作 Skill 绑定文件已损坏', 'The writing Skill binding file is damaged.', '執筆スキルの割り当てファイルが壊れています。') })
  }
}

function requireBoundSkill(skillId: string) {
  const skill = skillRegistry.getById(skillId)
  if (!skill) {
    throw authorError(currentInterfaceLocale(), { note: note('写作 Skill 绑定目标不存在：{skillId}', 'The bound writing Skill is missing: {skillId}', '割り当てた執筆スキル「{skillId}」が見つかりません。', { skillId: authorOwned(skillId) }) })
  }
  if (!skill.writingSkill.compatible) {
    throw authorError(currentInterfaceLocale(), { note: note('写作 Skill 绑定目标不兼容：{skillId}', 'The bound writing Skill is incompatible with this book: {skillId}', '割り当てた執筆スキル「{skillId}」はこの作品では使えません。', { skillId: authorOwned(skillId) }) })
  }
  return skill
}

async function writeBindingsFile(
  projectSession: ProjectSessionContext,
  bindings: WritingSkillBindingsMap,
  markSideEffectStarted?: () => void,
): Promise<void> {
  markSideEffectStarted?.()
  const result = await ipc.invokeWithProjectSession(
    projectSession,
    'fs:write-file',
    bindingPath(projectSession.projectPath),
    `${JSON.stringify({ version: 1, bindings }, null, 2)}\n`,
    projectSession.projectPath,
  )
  if (!result.success) {
    const failure = resultFailure(result)
    throw failure ? authorError(currentInterfaceLocale(), failure) : new Error('Could not save writing skill bindings')
  }
}

export async function saveWritingSkillBinding(
  projectSession: ProjectSessionContext,
  stage: WritingSkillStage,
  skillId: string | null,
  signal?: AbortSignal,
  markSideEffectStarted?: () => void,
): Promise<void> {
  if (!WRITING_SKILL_STAGES.includes(stage)) throw new Error('Invalid writing skill stage')
  if (skillId !== null) {
    const skill = skillRegistry.getById(skillId)
    if (skill && !skill.writingSkill.compatible) {
      throw new Error('Incompatible writing skills cannot be bound to a workflow stage')
    }
    if (!SKILL_ID_RE.test(skillId)) {
      throw new Error('Invalid writing skill identifier')
    }
  }
  const current = await loadWritingSkillBindings(projectSession)
  if (signal?.aborted) throw new Error('Writing skill binding was cancelled before commit')
  const bindings: WritingSkillBindingsMap = { ...current.bindings }
  if (skillId) bindings[stage] = [skillId]
  else delete bindings[stage]
  await writeBindingsFile(projectSession, bindings, markSideEffectStarted)
}

export async function toggleWritingSkillBinding(
  projectSession: ProjectSessionContext,
  stage: WritingSkillStage,
  skillId: string,
  enabled: boolean,
  signal?: AbortSignal,
  markSideEffectStarted?: () => void,
): Promise<WritingSkillBindingsMap> {
  if (!WRITING_SKILL_STAGES.includes(stage)) throw new Error('Invalid writing skill stage')
  if (!SKILL_ID_RE.test(skillId)) {
    throw new Error('Invalid writing skill identifier')
  }
  if (enabled) {
    const skill = skillRegistry.getById(skillId)
    if (skill && !skill.writingSkill.compatible) {
      throw new Error('Incompatible writing skills cannot be bound to a workflow stage')
    }
  }
  const current = await loadWritingSkillBindings(projectSession)
  if (signal?.aborted) throw new Error('Writing skill binding was cancelled before commit')
  const bindings: WritingSkillBindingsMap = { ...current.bindings }
  const existing = bindings[stage] ?? []
  const next = enabled
    ? (existing.includes(skillId) ? existing : [...existing, skillId])
    : existing.filter(id => id !== skillId)
  if (next.length > 0) bindings[stage] = next
  else delete bindings[stage]
  await writeBindingsFile(projectSession, bindings, markSideEffectStarted)
  return bindings
}

function buildFrozenStageSkill(
  stage: WritingSkillStage,
  skillIds: string[],
  writingLanguage: WritingLanguage,
): FrozenWritingSkill | null {
  if (skillIds.length === 0) return null
  const loaded = skillIds.map(id => {
    const skill = requireBoundSkill(id)
    const content = skill.localizedContent?.[writingLanguage] ?? skill.content
    return { id, skill, content }
  })
  const first = loaded[0]
  const content = loaded.length === 1
    ? first.content
    : loaded.map(item => item.content).join('\n\n---\n\n')
  return Object.freeze({
    skillId: loaded.length === 1 ? first.id : loaded.map(item => item.id).join('+'),
    name: loaded.length === 1
      ? (first.skill.metadata.displayName ?? first.skill.metadata.name)
      : loaded.map(item => item.skill.metadata.displayName ?? item.skill.metadata.name).join(' + '),
    stage,
    source: first.skill.source,
    writingLanguage,
    content,
    utf8Bytes: new TextEncoder().encode(content).byteLength,
  })
}

export async function freezeWritingSkill(
  projectSession: ProjectSessionContext,
  stage: WritingSkillStage,
  writingLanguage: WritingLanguage,
): Promise<FrozenWritingSkill | null> {
  const { bindings } = await loadWritingSkillBindings(projectSession)
  const skillIds = bindings[stage]
  if (!skillIds || skillIds.length === 0) return null
  return buildFrozenStageSkill(stage, skillIds, writingLanguage)
}

export async function freezeWritingSkillsSnapshot(
  projectSession: ProjectSessionContext,
  writingLanguage: WritingLanguage,
): Promise<FrozenWritingSkillSnapshot> {
  await skillRegistry.loadAll()
  const { bindings } = await loadWritingSkillBindings(projectSession)
  const snapshot: Partial<Record<WritingSkillStage, FrozenWritingSkill>> = {}
  for (const stage of WRITING_SKILL_STAGES) {
    const skillIds = bindings[stage]
    if (!skillIds || skillIds.length === 0) continue
    const frozen = buildFrozenStageSkill(stage, skillIds, writingLanguage)
    if (frozen) snapshot[stage] = frozen
  }
  return Object.freeze(snapshot)
}
