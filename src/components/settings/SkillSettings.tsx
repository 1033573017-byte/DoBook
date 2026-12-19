import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ChevronRight, Download, FileText, FolderOpen, Link2, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import type { ProjectSessionContext } from '../../shared/ipc-channels'
import { projectSessionContextFromProject, sameProjectSessionContext } from '../../shared/project-session-context'
import {
  MAX_WRITING_SKILL_BYTES,
  WRITING_SKILL_STAGES,
  type LocalWritingSkillInspection,
  type LocalWritingSkillSourceKind,
  type RemoteWritingSkillInspection,
  type WritingSkillStage,
} from '../../shared/writing-skills'
import { currentInterfaceLocale, useLocaleStore } from '../../stores/locale-store'
import { useProjectStore } from '../../stores/project-store'
import { ipc } from '../../services/ipc-client'
import { skillRegistry, type LoadedSkill } from '../../services/agent/skill-registry'
import {
  getStageSkillIds,
  loadWritingSkillBindings,
  toggleWritingSkillBinding,
  type WritingSkillBindingsMap,
} from '../../services/agent/writing-skill-bindings'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { NativeSelect } from '../ui/NativeSelect'
import { confirm as confirmAction } from '../ui/Confirm'
import ProjectSettingsLock from './ProjectSettingsLock'
import { useUnsavedSettings } from './unsaved-settings'
import { authorError, displayedErrorMessage, resultFailure, titledFallback } from '../../i18n/app-errors'
import { note } from '../../shared/failure'
import { SETTINGS_FIELD } from './settings-field'
import { cn } from '../../lib/utils'
import {
  REASON_COPY,
  SOURCE_COPY,
  STAGE_COPY,
  SkillSheetView,
  formatBytes,
  localizedSkillDescription,
  localizedSkillLabel,
  skillLabel,
  stageCopy,
  stageShortCopy,
} from './SkillSheetView'

const LOCAL_SOURCE_COPY: Record<LocalWritingSkillSourceKind, readonly [string, string, string]> = {
  folder: ['本机文件夹', 'Local folder', 'ローカルフォルダー'],
  file: ['本机文件', 'Local file', 'ローカルファイル'],
}

type Bindings = WritingSkillBindingsMap

type SkillCandidate =
  | { origin: 'github'; inspection: RemoteWritingSkillInspection }
  | { origin: 'local'; inspection: LocalWritingSkillInspection }

function CandidateCard({ candidate, busy, onInstall }: {
  candidate: SkillCandidate
  busy: boolean
  onInstall: () => void
}) {
  const text = useLocaleStore(state => state.text)
  const { inspection } = candidate
  const local = candidate.origin === 'local' ? candidate.inspection : null
  const sourceLabel = local
    ? text(`${LOCAL_SOURCE_COPY[local.sourceKind][0]} ${local.sourceName}`, `${LOCAL_SOURCE_COPY[local.sourceKind][1]} ${local.sourceName}`, `${LOCAL_SOURCE_COPY[local.sourceKind][2]} ${local.sourceName}`)
    : 'GitHub'
  return (
    <div role="group" aria-label={text('待安装的 Skill', 'Skill to install', 'インストール予定の Skill')} className="rounded-[var(--radius-panel)] border border-[var(--rule)] bg-[var(--paper)] px-4 py-3">
      <div className="flex items-start gap-3">
        {inspection.compatible
          ? <ShieldCheck size={17} aria-hidden className="mt-0.5 shrink-0 text-[var(--ok)]" />
          : <AlertTriangle size={17} aria-hidden className="mt-0.5 shrink-0 text-[var(--warn)]" />}
        <div className="min-w-0 flex-1">
          <div className="break-words text-sm font-medium text-[var(--ink)]">{inspection.metadata.name}</div>
          <p className="mt-0.5 break-words text-xs leading-5 text-[var(--ink-3)]">{inspection.metadata.description}</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--ink-2)]">
            <span>{text('来源', 'Source', '提供元')}: {sourceLabel}</span>
            <span>{text('建议阶段', 'Suggested stage', '推奨工程')}: {stageCopy(text, inspection.suggestedStage)}</span>
            <span>{text('语言', 'Language', '言語')}: {inspection.metadata.language}</span>
            <span>{text('大小', 'Size', 'サイズ')}: {formatBytes(inspection.utf8Bytes)}</span>
          </div>
          {local && local.bundledFiles.length > 0 && (
            <p className="mt-2 break-words text-xs leading-5 text-[var(--ink-2)]">
              {text('并入提示词', 'Merged into the prompt', 'プロンプトに含めるファイル')}: {local.bundledFiles.join(text('、', ', ', '、'))}
            </p>
          )}
          {local && local.unbundledReferences.length > 0 && (
            <p className="mt-1 break-words text-xs leading-5 text-[var(--ink-3)]">
              {text(
                `SKILL.md 引用了这些文件，但它们不会随 Skill 安装，模型看不到：${local.unbundledReferences.join('、')}`,
                `SKILL.md links to these files, but they are not installed with the skill and the model cannot see them: ${local.unbundledReferences.join(', ')}`,
                `${local.unbundledReferences.join('、')}は SKILL.md の参照先ですが、インストールされないためモデルからは見えません。`,
              )}
            </p>
          )}
          {local && local.skippedFiles.length > 0 && (
            <p className="mt-1 break-words text-xs leading-5 text-[var(--ink-3)]">
              {text(
                `不会安装（写作流程只读取提示词，用不到这些文件）：${local.skippedFiles.join('、')}`,
                `Not installed (writing workflows only read the prompt and cannot use these files): ${local.skippedFiles.join(', ')}`,
                `執筆工程ではプロンプトだけを読み取るため、${local.skippedFiles.join('、')}はインストールしません。`,
              )}
            </p>
          )}
          {!inspection.compatible && (
            <p role="alert" className="mt-2 text-xs leading-5 text-[var(--warn)]">
              {inspection.reasons.map((reason) => {
                const copy = REASON_COPY[reason]
                return copy ? text(copy[0], copy[1], copy[2]) : reason
              }).join(text('；', '; ', '、'))}
              {local?.sourceKind === 'file' && inspection.reasons.includes('relative-reference') && text(
                '。如果 Skill 附带 references 文件，请改用「选择文件夹」导入整个 Skill。',
                '. If the skill ships reference files, use Choose folder to import the whole skill.',
                '。参照ファイルが付属する場合は、「フォルダーを選択」から Skill 全体をインポートしてください。',
              )}
            </p>
          )}
        </div>
        <Button variant="primary" size="sm" onClick={onInstall} disabled={busy || !inspection.compatible}>
          <Download size={13} aria-hidden />
          {text('确认安装', 'Confirm install', 'インストールを確定')}
        </Button>
      </div>
    </div>
  )
}

export default function SkillSettings() {
  const text = useLocaleStore(state => state.text)
  const project = useProjectStore(state => state.currentProject)
  const projectSession = useMemo(() => projectSessionContextFromProject(project), [project])
  const [skills, setSkills] = useState<LoadedSkill[]>([])
  const [stored, setStored] = useState<{ session: ProjectSessionContext | null; bindings: Bindings }>({ session: null, bindings: {} })
  const bindings = sameProjectSessionContext(stored.session, projectSession) ? stored.bindings : {}
  const setBindings = (session: ProjectSessionContext, next: Bindings | ((previous: Bindings) => Bindings)) => {
    if (!sameProjectSessionContext(session, projectSessionContextFromProject(useProjectStore.getState().currentProject))) return
    setStored(previous => ({
      session,
      bindings: typeof next === 'function' ? next(sameProjectSessionContext(previous.session, session) ? previous.bindings : {}) : next,
    }))
  }
  const [sourceUrl, setSourceUrl] = useState('')
  const [candidate, setCandidate] = useState<SkillCandidate | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedSkill, setSelectedSkill] = useState<LoadedSkill | null>(null)
  useUnsavedSettings(sourceUrl.trim() !== '' || candidate !== null)

  const reload = async (session: ProjectSessionContext | null = projectSession) => {
    try {
      await skillRegistry.loadAll()
    } finally {
      setSkills(skillRegistry.listAll())
    }
    if (session) {
      const loaded = await loadWritingSkillBindings(session)
      setBindings(session, loaded.bindings)
    }
    window.dispatchEvent(new CustomEvent('pagekin:skills-updated'))
  }

  useEffect(() => {
    let disposed = false
    void (async () => {
      try {
        await skillRegistry.loadAll()
        if (disposed) return
        setSkills(skillRegistry.listAll())
        if (projectSession) {
          const loaded = await loadWritingSkillBindings(projectSession)
          if (!disposed) setBindings(projectSession, loaded.bindings)
        }
      } catch (cause) {
        if (!disposed) {
          setSkills(skillRegistry.listAll())
          setError(displayedErrorMessage(currentInterfaceLocale(), cause))
        }
      }
    })()
    return () => { disposed = true }
  }, [projectSession])

  const inspectSource = async () => {
    setBusy(true)
    setError(null)
    setCandidate(null)
    try {
      const result = await ipc.invoke('skills:inspect-github', sourceUrl.trim())
      if (!result.success || !result.inspection) throw authorError(currentInterfaceLocale(), titledFallback(note('Skill 检查失败', 'Skill inspection failed.', 'Skill のチェックに失敗しました。'), resultFailure(result)))
      setCandidate({ origin: 'github', inspection: result.inspection })
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const pickLocal = async (kind: LocalWritingSkillSourceKind) => {
    setBusy(true)
    setError(null)
    try {
      const result = await ipc.invoke('skills:pick-local', kind)
      if (result.success && result.cancelled) return
      setCandidate(null)
      if (!result.success || !result.inspection) throw authorError(currentInterfaceLocale(), titledFallback(note('Skill 检查失败', 'Skill inspection failed.', 'Skill のチェックに失敗しました。'), resultFailure(result)))
      setCandidate({ origin: 'local', inspection: result.inspection })
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const installCandidate = async () => {
    if (!candidate?.inspection.compatible) return
    const { inspection } = candidate
    if (!await confirmAction(text(
      `确认把“${inspection.metadata.name}”安装到全局写作 Skill 库？安装时会重新读取并核对内容。`,
      `Install “${inspection.metadata.name}” in the global writing skill library? Its content will be read again and verified.`,
      `「${inspection.metadata.name}」を全体の執筆 Skill ライブラリにインストールしますか？インストール時に内容を再読み込みして照合します。`,
    ), { title: text('安装写作 Skill', 'Install writing skill', '執筆 Skill をインストール') })) return
    setBusy(true)
    setError(null)
    try {
      const result = candidate.origin === 'local'
        ? await ipc.invoke('skills:install-local', candidate.inspection.candidateId)
        : await ipc.invoke('skills:install-github', candidate.inspection.sourceUrl)
      if (!result.success) throw authorError(currentInterfaceLocale(), titledFallback(note('Skill 安装失败', 'Skill installation failed.', 'Skill をインストールできませんでした。'), resultFailure(result)))
      await reload()
      setCandidate(null)
      if (candidate.origin === 'github') setSourceUrl('')
    } catch (cause) {
      setCandidate(null)
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const toggleBinding = async (stage: WritingSkillStage, skillId: string, enabled: boolean) => {
    if (!projectSession) return
    setBusy(true)
    setError(null)
    try {
      const next = await toggleWritingSkillBinding(projectSession, stage, skillId, enabled)
      setBindings(projectSession, next)
      window.dispatchEvent(new CustomEvent('pagekin:skills-updated'))
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const uninstall = async (skill: LoadedSkill) => {
    if (skill.source !== 'user') return
    if (!await confirmAction(text(
      `卸载“${skillLabel(skill)}”？当前项目中的绑定也会解除。`,
      `Uninstall “${skillLabel(skill)}”? Its bindings in the current project will also be removed.`,
      `「${skillLabel(skill)}」をアンインストールしますか？このプロジェクトの割り当ても解除されます。`,
    ), { title: text('卸载写作 Skill', 'Uninstall writing skill', '執筆 Skill をアンインストール'), danger: true })) return
    setBusy(true)
    setError(null)
    try {
      if (projectSession) {
        const { bindings: current } = await loadWritingSkillBindings(projectSession)
        for (const stage of WRITING_SKILL_STAGES) {
          if (getStageSkillIds(current, stage).includes(skill.skillId)) {
            await toggleWritingSkillBinding(projectSession, stage, skill.skillId, false)
          }
        }
      }
      const result = await ipc.invoke('skills:uninstall-user', skill.metadata.name)
      if (!result.success) throw authorError(currentInterfaceLocale(), titledFallback(note('Skill 卸载失败', 'Skill uninstall failed.', 'Skill をアンインストールできませんでした。'), resultFailure(result)))
      await reload()
    } catch (cause) {
      setError(displayedErrorMessage(currentInterfaceLocale(), cause))
    } finally {
      setBusy(false)
    }
  }

  const compatibleSkills = skills.filter(skill => skill.writingSkill.compatible)

  if (selectedSkill) {
    return (
      <SkillSheetView
        skill={selectedSkill}
        bindings={bindings}
        embedded
        onBack={() => setSelectedSkill(null)}
      />
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <section className="space-y-3" aria-labelledby="writing-skill-source-title">
        <div>
          <h3 id="writing-skill-source-title" className="text-sm font-semibold text-[var(--ink)]">
            {text('导入写作 Skill', 'Import a writing skill', '執筆 Skill をインポート')}
          </h3>
          <p className="mt-1 text-xs leading-5 text-[var(--ink-3)]">
            {text(
              '支持单个 SKILL.md，或根目录含 SKILL.md 的文件夹。只并入它和它引用的文本，脚本、hook、子代理和工具调用不会安装。',
              'A single SKILL.md, or a folder with SKILL.md at its root. Only it and the text it references are merged into the prompt; scripts, hooks, subagents, and tool calls are not installed.',
              'SKILL.md 単体か、直下に SKILL.md があるフォルダーを選べます。プロンプトに取り込むのは SKILL.md とその参照テキストだけで、スクリプト、hook、サブエージェント、ツール呼び出しはインストールしません。',
            )}
          </p>
        </div>
        <div className="overflow-hidden rounded-[var(--radius-panel)] border border-[var(--rule)] bg-[var(--paper)]">
          <div className="flex flex-wrap items-center gap-3 p-4">
            <FolderOpen size={18} aria-hidden className="shrink-0 text-[var(--ink-2)]" />
            <div className="min-w-0 flex-1 basis-48">
              <div className="text-sm font-medium text-[var(--ink)]">{text('本机 Skill', 'Local skill', 'ローカルの Skill')}</div>
              <p className="mt-0.5 text-xs text-[var(--ink-3)]">
                {text(
                  `Skill 文件夹或单个 .md 文件，合并后不超过 ${MAX_WRITING_SKILL_BYTES / 1024} KiB`,
                  `A skill folder or a single .md file, up to ${MAX_WRITING_SKILL_BYTES / 1024} KiB after merging`,
                  `Skill フォルダーまたは単一の .md ファイル（結合後の上限：${MAX_WRITING_SKILL_BYTES / 1024} KiB）`,
                )}
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => pickLocal('folder')} disabled={busy}>
                <FolderOpen size={13} aria-hidden />
                {text('选择文件夹', 'Choose folder', 'フォルダーを選択')}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => pickLocal('file')} disabled={busy}>
                <FileText size={13} aria-hidden />
                {text('选择文件', 'Choose file', 'ファイルを選択')}
              </Button>
            </div>
          </div>
          <div className="space-y-2 border-t border-[var(--rule)] p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--ink-2)]">
              <Link2 size={13} aria-hidden />
              {text('从 GitHub 导入', 'Import from GitHub', 'GitHub からインポート')}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1 basis-48">
                <Input
                  value={sourceUrl}
                  onChange={event => setSourceUrl(event.target.value)}
                  placeholder="https://github.com/owner/repository"
                  aria-label={text('GitHub Skill 地址', 'GitHub skill URL', 'GitHub の Skill のURL')}
                  className={cn("w-full", SETTINGS_FIELD)}
                />
              </div>
              <Button variant="secondary" size="sm" onClick={inspectSource} disabled={busy || !sourceUrl.trim()}>
                <RefreshCw size={13} aria-hidden className={busy ? 'animate-spin' : ''} />
                {text('只读检查', 'Inspect', '読み取り専用で確認')}
              </Button>
            </div>
          </div>
        </div>
        {candidate && <CandidateCard candidate={candidate} busy={busy} onInstall={installCandidate} />}
        {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}
      </section>

      <ProjectSettingsLock>
        <section className="space-y-3" aria-labelledby="writing-skill-bindings-title">
          <div>
            <h3 id="writing-skill-bindings-title" className="text-sm font-semibold text-[var(--ink)]">
              {text('当前项目阶段绑定', 'Current project stage bindings', 'このプロジェクトの工程別割り当て')}
            </h3>
            <p className="mt-1 text-xs text-[var(--ink-3)]">
              {projectSession
                ? text('每个阶段支持同时叠加启用多个 Skill（通用 + 单书专属并行生效）；工作流启动时会冻结当次内容。', 'Multiple skills can be enabled per stage and merged together; content is frozen when the workflow starts.', '各工程に複数の Skill を同時割り当てできます。実行開始時の内容を結合して使います。')
                : text('请先打开项目再绑定 Skill。', 'Open a project to bind skills.', 'プロジェクトを開いてから Skill を割り当ててください。')}
            </p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {WRITING_SKILL_STAGES.map(stage => {
              const boundIds = getStageSkillIds(bindings, stage)
              const unboundSkills = compatibleSkills.filter(skill => !boundIds.includes(skill.skillId))
              return (
                <div key={stage} className="space-y-2 rounded-[var(--radius-panel)] border border-[var(--rule)] bg-[var(--paper)] p-3 text-xs text-[var(--ink-2)]">
                  <div className="font-medium text-[var(--ink)]">{stageCopy(text, stage)}</div>
                  {boundIds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {boundIds.map(id => {
                        const matched = skills.find(skill => skill.skillId === id)
                        const label = matched ? localizedSkillLabel(matched, text) : id
                        return (
                          <button
                            key={id}
                            type="button"
                            disabled={busy || !projectSession}
                            onClick={() => { void toggleBinding(stage, id, false) }}
                            className="inline-flex items-center gap-1 rounded-full border border-[var(--ok)]/35 bg-[var(--ok)]/10 px-2.5 py-0.5 text-[0.7rem] text-[var(--ok)] transition-colors hover:bg-[var(--ok)]/20"
                            title={text('点击取消绑定', 'Click to unbind', 'クリックで解除')}
                          >
                            <span>{label}</span>
                            <span aria-hidden="true">×</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                  <NativeSelect
                    className={SETTINGS_FIELD}
                    value=""
                    onChange={event => {
                      if (event.target.value) void toggleBinding(stage, event.target.value, true)
                    }}
                    disabled={busy || !projectSession || unboundSkills.length === 0}
                    aria-label={text(`${STAGE_COPY[stage][0]} 添加 Skill`, `Add ${STAGE_COPY[stage][1]} skill`, `${STAGE_COPY[stage][2]} に Skill を追加`)}
                  >
                    <option value="">{unboundSkills.length > 0 ? text('+ 添加 Skill…', '+ Add skill…', '+ Skill を追加…') : text('已全部启用', 'All added', 'すべて追加済み')}</option>
                    {unboundSkills.map(skill => (
                      <option key={skill.skillId} value={skill.skillId}>{localizedSkillLabel(skill, text)}</option>
                    ))}
                  </NativeSelect>
                </div>
              )
            })}
          </div>
        </section>

        <section className="space-y-2" aria-labelledby="writing-skill-library-title">
          <h3 id="writing-skill-library-title" className="text-sm font-semibold text-[var(--ink)]">
            {text('Skill 库', 'Skill library', 'Skill ライブラリ')}
          </h3>
          {skills.length === 0 ? (
            <div className="rounded-[var(--radius-panel)] border border-dashed border-[var(--rule)] py-8 text-center text-xs text-[var(--ink-3)]">
              {text('暂无可用 Skill', 'No skills available', '利用できる Skill はありません。')}
            </div>
          ) : skills.map(skill => {
            const activeStages = WRITING_SKILL_STAGES.filter(stage => getStageSkillIds(bindings, stage).includes(skill.skillId))
            const damaged = skill.writingSkill.reasons.includes('bundle-damaged')
            let statusLabel = text('不兼容', 'Incompatible', '非対応')
            if (skill.writingSkill.compatible) statusLabel = text('兼容', 'Compatible', '対応')
            else if (damaged) statusLabel = text('已损坏', 'Damaged', '破損')
            return (
              <div
                key={skill.skillId}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedSkill(skill)}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    setSelectedSkill(skill)
                  }
                }}
                className="group flex cursor-pointer items-start gap-3 rounded-[var(--radius-panel)] border border-[var(--rule)] bg-[var(--paper)] px-4 py-3 transition-colors hover:border-[var(--accent)] hover:bg-[var(--sunken)]/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/40"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-[var(--ink)]">{localizedSkillLabel(skill, text)}</span>
                    <span className="rounded-full bg-[var(--sunken)] px-2 py-0.5 text-[0.68rem] text-[var(--ink-3)]">
                      {text(SOURCE_COPY[skill.source][0], SOURCE_COPY[skill.source][1], SOURCE_COPY[skill.source][2])}
                    </span>
                    <span className={`text-[0.68rem] ${skill.writingSkill.compatible ? 'text-[var(--ok)]' : 'text-[var(--warn)]'}`}>
                      {statusLabel}
                    </span>
                    <span className="ml-auto inline-flex items-center gap-0.5 text-[0.68rem] text-[var(--ink-3)] transition-colors group-hover:text-[var(--accent)]">
                      {text('查看详情', 'Details', '詳細を見る')}
                      <ChevronRight size={13} aria-hidden />
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-[var(--ink-3)]">{localizedSkillDescription(skill, text)}</p>
                  {damaged && (
                    <p className="mt-1 text-xs leading-5 text-[var(--warn)]">
                      {text(REASON_COPY['bundle-damaged'][0], REASON_COPY['bundle-damaged'][1], REASON_COPY['bundle-damaged'][2])}
                    </p>
                  )}
                  <div className="mt-1 flex flex-wrap gap-x-4 text-[0.7rem] text-[var(--ink-2)]">
                    <span>{text('版本', 'Version', 'バージョン')}: {skill.metadata.version ?? '—'}</span>
                    <span>{text('语言', 'Language', '言語')}: {skill.writingSkill.metadata.language}</span>
                    <span>{text('大小', 'Size', 'サイズ')}: {formatBytes(skill.writingSkill.utf8Bytes)}</span>
                    <span>{text('启用阶段', 'Enabled stage', '使用する工程')}: {activeStages.length ? activeStages.map(stage => stageCopy(text, stage)).join(text('、', ', ', '、')) : text('未启用', 'None', '未使用')}</span>
                  </div>
                  {skill.writingSkill.compatible && projectSession && (
                    <div className="mt-2 flex flex-wrap gap-1.5" onClick={event => event.stopPropagation()}>
                      {WRITING_SKILL_STAGES.map(stage => {
                        const checked = activeStages.includes(stage)
                        return (
                          <button
                            key={stage}
                            type="button"
                            disabled={busy}
                            onClick={() => { void toggleBinding(stage, skill.skillId, !checked) }}
                            className={cn(
                              'rounded-full border px-2 py-0.5 text-[0.68rem] transition-colors',
                              checked
                                ? 'border-[var(--ok)]/40 bg-[var(--ok)]/12 text-[var(--ok)]'
                                : 'border-[var(--rule)] bg-[var(--sunken)]/50 text-[var(--ink-3)] hover:border-[var(--rule-strong)] hover:text-[var(--ink-2)]',
                            )}
                          >
                            {checked ? '✓ ' : ''}{stageShortCopy(text, stage)}
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
                {skill.source === 'user' && (
                  <Button
                    variant="icon"
                    size="sm"
                    onClick={event => { event.stopPropagation(); void uninstall(skill) }}
                    disabled={busy}
                    aria-label={text(`卸载 ${skillLabel(skill)}`, `Uninstall ${skillLabel(skill)}`, `${skillLabel(skill)}をアンインストール`)}
                  >
                    <Trash2 size={14} />
                  </Button>
                )}
              </div>
            )
          })}
        </section>
      </ProjectSettingsLock>
    </div>
  )
}
