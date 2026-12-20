import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, ChevronRight, CircleDashed, GitBranch, History, Library, Settings, Sparkles, Trash2, type LucideIcon } from 'lucide-react'
import { ARCH_STEP_NAMES, type ArchStepKey } from '../../services/architecture-step-selection'
import { SECTION_NUMERALS, SECTION_ORDER } from './architecture/architecture-sections'
import { useLocaleStore } from '../../stores/locale-store'
import { useEditorStore } from '../../stores/editor-store'
import { openBuiltinEditor } from '../../stores/open-builtin-editor'
import { useProjectStore } from '../../stores/project-store'
import { projectSessionContextFromProject } from '../../shared/project-session-context'
import { ipc } from '../../services/ipc-client'
import { leaveSettingsThen } from '../settings/unsaved-settings'
import { createProjectArchTabId, shouldSyncProjectArchTab } from '../editor/arch-file-refresh-policy'
import { WRITING_SKILL_STAGES } from '../../shared/writing-skills'
import { skillRegistry, type LoadedSkill } from '../../services/agent/skill-registry'
import { getStageSkillIds, loadWritingSkillBindings, type WritingSkillBindingsMap } from '../../services/agent/writing-skill-bindings'
import { useStageStore } from '../../stores/navigation/stage-store'
import { localizedSkillLabel, stageShortCopy } from '../settings/SkillSheetView'
import type { ResourcePage, WorkStage } from '../../stores/navigation/navigation-intents'
import { chapterLabel } from '../../shared/chapter-label'
import type { ChapterRow, StageLocation, StageProgress, StageStatus } from '../../stores/navigation/stage-progress'
import { ProgressRing } from './ProgressRing'
import { CHAPTER_PHASE_TEXT, CHAPTER_RUNNING_TEXT, RESOURCE_NAMES, STAGE_NAMES } from './stage-text'
import { pluralEn } from '../../shared/plural-en'
import SpinePrompt from '../star-prompt/SpinePrompt'

import type { LocalizedText as Text } from '../../i18n/core'

const RESOURCE_ICONS: Record<ResourcePage, LucideIcon> = { plot: GitBranch, knowledge: Library, history: History }

function stageMeta(status: StageStatus, text: Text): string {
  const todo = status.progress.state === 'todo'
  switch (status.stage) {
    case 'setup':
      return status.missing.length === 0 ? text('完成', 'Done', '完了') : text(`还差 ${status.missing.length} 项`, `${status.missing.length} left`, `残り${status.missing.length}項目`)
    case 'architecture':
      return todo ? text('前提、角色、世界观、大纲', 'Premise, cast, world, outline', '物語の前提、登場人物、世界観、アウトライン') : `${status.filled} / ${status.total}`
    case 'blueprint':
      if (todo) return text('逐章规划', 'Plan each chapter', '章ごとの計画')
      return status.total > status.planned
        ? text(`${status.planned} / ${status.total} 章`, `${status.planned} / ${status.total} ${pluralEn(status.total, 'chapter')}`, `${status.planned} / ${status.total}章`)
        : text(`${status.planned} 章`, `${status.planned} ${pluralEn(status.planned, 'chapter')}`, `${status.planned}章`)
    case 'manuscript':
      if (todo) return text('写作、审稿、修稿、定稿', 'Write, review, revise, finalize', '執筆、レビュー、改稿、定稿')
      return status.total > 0
        ? text(`${status.finalized} / ${status.total} 定稿`, `${status.finalized} / ${status.total} final`, `${status.finalized} / ${status.total}章が定稿済み`)
        : text(`${status.finalized} 章定稿`, `${status.finalized} final`, `${status.finalized}章が定稿済み`)
  }
}

export function StageMark({ progress }: { progress: StageProgress }) {
  if (progress.state === 'done') return <span className="stage-mark stage-mark--done"><Check size={13} strokeWidth={2.6} aria-hidden="true" /></span>
  if (progress.state === 'todo') return <CircleDashed className="stage-mark stage-mark--todo" size={22} strokeWidth={1.4} aria-hidden="true" />
  return <ProgressRing className="stage-mark" size={22} stroke={2.5} ratio={progress.ratio} />
}

function ChapterStatus({ row, text }: { row: ChapterRow; text: Text }) {
  if (row.running) return <span className="stage-chapter-status" data-tone="accent">{text(...CHAPTER_RUNNING_TEXT)}</span>
  if (row.phase === 'final') return <span className="stage-chapter-dot" role="img" aria-label={text(...CHAPTER_PHASE_TEXT.final)} />
  if (row.phase === 'todo') return null
  return <span className="stage-chapter-status">{text(...CHAPTER_PHASE_TEXT[row.phase])}</span>
}

interface StageSpineProps {
  stages: readonly StageStatus[]
  chapters: readonly ChapterRow[]
  location: StageLocation | null
  onStage: (stage: WorkStage) => void
  onChapter: (chapterNumber: number) => void
  onResource: (page: ResourcePage) => void
  settingsOpen?: boolean
  onSettings: () => void
  trashCount?: number
  onTrash?: () => void
}

export default function StageSpine({ stages, chapters, location: activeLocation, settingsOpen, onStage, onChapter, onResource, onSettings, trashCount = 0, onTrash }: StageSpineProps) {
  const location = settingsOpen ? null : activeLocation
  const text = useLocaleStore(s => s.text)
  const currentStage = location?.kind === 'stage' ? location.stage : null
  const currentChapter = location?.kind === 'stage' ? location.chapter : undefined
  const activeTab = useEditorStore(s => s.tabs.find(candidate => candidate.id === s.activeTabId))
  const [archExpanded, setArchExpanded] = useState(() => currentStage === 'architecture')
  const [skillsExpanded, setSkillsExpanded] = useState(false)
  const [skills, setSkills] = useState<LoadedSkill[]>([])
  const [skillBindings, setSkillBindings] = useState<WritingSkillBindingsMap>({})
  const selectedSkillId = useStageStore(s => s.selectedSkillId)
  const clearSkill = () => useStageStore.setState({ selectedSkillId: null })
  const project = useProjectStore(s => s.currentProject)
  const projectSession = useMemo(() => projectSessionContextFromProject(project), [project])

  const activeArchSection = useMemo<ArchStepKey | null>(() => {
    if (settingsOpen || selectedSkillId || !activeTab) return null
    if (activeTab.type === 'character') return 'characters'
    if (activeTab.type === 'arch-file' && activeTab.filePath) {
      if (activeTab.filePath === 'ai-novel://core/premise' || activeTab.filePath.endsWith('premise.md')) return 'premise'
      if (activeTab.filePath === 'ai-novel://core/characters' || activeTab.filePath.endsWith('characters.md')) return 'characters'
      if (activeTab.filePath === 'ai-novel://core/worldbuilding' || activeTab.filePath.endsWith('worldbuilding.md')) return 'worldbuilding'
      if (activeTab.filePath === 'ai-novel://core/synopsis' || activeTab.filePath.endsWith('synopsis.md')) return 'synopsis'
    }
    return null
  }, [activeTab, selectedSkillId, settingsOpen])
  const currentRow = useRef<HTMLButtonElement>(null)
  const chapterList = useRef<HTMLOListElement>(null)
  const chapterListShown = currentStage === 'manuscript' && chapters.length > 0

  const refreshSkills = useCallback(async () => {
    try {
      await skillRegistry.loadAll()
      setSkills(skillRegistry.listAll())
    } catch {
      setSkills(skillRegistry.listAll())
    }
    if (!projectSession) {
      setSkillBindings({})
      return
    }
    try {
      const loaded = await loadWritingSkillBindings(projectSession)
      setSkillBindings(loaded.bindings)
    } catch {
      // keep existing bindings on transient error
    }
  }, [projectSession])

  useEffect(() => {
    void refreshSkills()
    const onUpdated = () => { void refreshSkills() }
    window.addEventListener('pagekin:skills-updated', onUpdated)
    window.addEventListener('focus', onUpdated)
    return () => {
      window.removeEventListener('pagekin:skills-updated', onUpdated)
      window.removeEventListener('focus', onUpdated)
    }
  }, [refreshSkills])

  const sortedSkills = useMemo(() => {
    const stageIndex = (skillId: string): number => {
      const idx = WRITING_SKILL_STAGES.findIndex(stage => getStageSkillIds(skillBindings, stage).includes(skillId))
      return idx === -1 ? WRITING_SKILL_STAGES.length : idx
    }
    return [...skills].sort((a, b) => {
      const ai = stageIndex(a.skillId)
      const bi = stageIndex(b.skillId)
      if (ai !== bi) return ai - bi
      return localizedSkillLabel(a, text).localeCompare(localizedSkillLabel(b, text), 'zh-CN')
    })
  }, [skills, skillBindings, text])

  const enabledSkillCount = useMemo(
    () => skills.filter(skill => WRITING_SKILL_STAGES.some(stage => getStageSkillIds(skillBindings, stage).includes(skill.skillId))).length,
    [skills, skillBindings],
  )

  useEffect(() => {
    if (currentStage === 'architecture') setArchExpanded(true)
  }, [currentStage])

  const jumpToArchSection = (key: ArchStepKey) => {
    clearSkill()
    setArchExpanded(true)
    leaveSettingsThen(() => {
      const currentProject = useProjectStore.getState().currentProject
      const session = projectSessionContextFromProject(currentProject)
      if (!currentProject || !session) return
      if (key === 'characters') {
        openBuiltinEditor('character-editor', text('角色名单', 'Cast', '登場人物一覧'), 'character')
        return
      }
      const projectKey = session.projectPath
      const filePath = `ai-novel://core/${key}`
      const tabId = createProjectArchTabId(projectKey, filePath)
      const store = useEditorStore.getState()
      const existing = store.tabs.find(candidate => candidate.id === tabId)
      if (existing) {
        store.setActiveTab(tabId)
      }
      void ipc.invokeWithProjectSession(session, 'db:project-core-get', projectKey)
        .then(raw => {
          const latestSession = projectSessionContextFromProject(useProjectStore.getState().currentProject)
          if (!latestSession || latestSession.projectPath !== projectKey || latestSession.leaseId !== session.leaseId) return
          const core = raw as Record<string, unknown> | null
          const content = (core?.[key] as string) || ''
          const latestStore = useEditorStore.getState()
          const currentTab = latestStore.tabs.find(candidate => candidate.id === tabId)
          if (currentTab) {
            latestStore.setActiveTab(tabId)
            if (shouldSyncProjectArchTab(currentTab, projectKey)) {
              latestStore.syncTabContent(tabId, content)
              latestStore.markTabSaved(tabId, content)
            }
          } else {
            latestStore.openFile({
              id: tabId,
              name: text(...ARCH_STEP_NAMES[key]),
              type: 'arch-file',
              filePath,
              content,
              savedContent: content,
              projectKey,
            })
          }
        })
        .catch(() => {
          if (!existing) onStage('architecture')
        })
    })
  }

  useEffect(() => {
    currentRow.current?.scrollIntoView({ block: 'nearest' })
  }, [currentChapter, chapterListShown])

  useEffect(() => {
    const list = chapterList.current
    if (!list) return
    let height = list.getBoundingClientRect().height
    const observer = new ResizeObserver(() => {
      const view = list.getBoundingClientRect()
      const rowBottom = (currentRow.current?.getBoundingClientRect().bottom ?? view.top) - view.top
      if (rowBottom <= height + 1 && rowBottom > view.height) currentRow.current?.scrollIntoView({ block: 'nearest' })
      height = view.height
    })
    observer.observe(list)
    return () => observer.disconnect()
  }, [chapterListShown])

  const row = (key: string, current: boolean, onClick: () => void, children: ReactNode, attributes: Record<string, string> = {}) => (
    <li key={key}>
      <button type="button" className="stage-row" aria-current={current && !selectedSkillId ? 'page' : undefined} onClick={() => { clearSkill(); onClick() }} {...attributes}>
        {children}
      </button>
    </li>
  )

  return (
    <nav className="stage-spine" aria-label={text('创作流程', 'Writing flow', '執筆工程')}>
      <div className="stage-spine-label" aria-hidden="true">{text('创作流程', 'Writing flow', '執筆工程')}</div>
      <ol className="stage-stages">
        {stages.map(status => {
          if (status.stage === 'architecture') {
            const isCurrent = currentStage === 'architecture'
            return (
              <li key={status.stage} className="stage-arch-group">
                <div className="stage-arch-row-wrap">
                  <button
                    type="button"
                    className="stage-row stage-row--arch"
                    aria-current={isCurrent && activeArchSection === null && !selectedSkillId ? 'page' : undefined}
                    data-state={status.progress.state}
                    data-stage={status.stage}
                    onClick={() => {
                      clearSkill()
                      setArchExpanded(true)
                      onStage(status.stage)
                    }}
                  >
                    <StageMark progress={status.progress} />
                    <span className="stage-row-name">{text(...STAGE_NAMES[status.stage])}</span>
                    <span className="stage-row-meta">{stageMeta(status, text)}</span>
                  </button>
                  <button
                    type="button"
                    className="stage-arch-toggle"
                    aria-expanded={archExpanded}
                    aria-label={archExpanded ? text('收起架构子项', 'Collapse architecture sections', '構成項目を折りたたむ') : text('展开架构子项', 'Expand architecture sections', '構成項目を展開')}
                    onClick={() => setArchExpanded(prev => !prev)}
                  >
                    {archExpanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                  </button>
                </div>
                {archExpanded && (
                  <ol className="stage-arch-sublist" aria-label={text('架构子项', 'Architecture sections', '構成の項目')}>
                    {SECTION_ORDER.map(key => {
                      const active = isCurrent && activeArchSection === key
                      return (
                        <li key={key}>
                          <button
                            type="button"
                            className="stage-arch-subitem"
                            aria-current={active ? 'true' : undefined}
                            onClick={() => jumpToArchSection(key)}
                          >
                            <span className="stage-arch-subnum">{SECTION_NUMERALS[key]}</span>
                            <span className="stage-arch-subname">{text(...ARCH_STEP_NAMES[key])}</span>
                            <span className="stage-arch-subdot" aria-hidden="true" />
                          </button>
                        </li>
                      )
                    })}
                  </ol>
                )}
              </li>
            )
          }
          return row(status.stage, currentStage === status.stage, () => onStage(status.stage), <>
            <StageMark progress={status.progress} />
            <span className="stage-row-name">{text(...STAGE_NAMES[status.stage])}</span>
            <span className="stage-row-meta">{stageMeta(status, text)}</span>
          </>, { 'data-state': status.progress.state, 'data-stage': status.stage })
        })}
      </ol>

      {chapterListShown && (
        <ol ref={chapterList} className="stage-chapters" aria-label={text('章节', 'Chapters', '章')}>
          {chapters.map(chapter => {
            const current = chapter.number === currentChapter
            return (
              <li key={chapter.number}>
                <button
                  ref={current ? currentRow : undefined}
                  type="button"
                  className="stage-chapter"
                  data-phase={chapter.phase}
                  aria-current={current && !selectedSkillId ? 'page' : undefined}
                  onClick={() => { clearSkill(); onChapter(chapter.number) }}
                >
                  <span className="stage-chapter-no">{chapter.number}</span>
                  <span className="stage-chapter-title">{chapter.title || chapterLabel(chapter.number, text)}</span>
                  <ChapterStatus row={chapter} text={text} />
                </button>
              </li>
            )
          })}
        </ol>
      )}

      {trashCount > 0 && onTrash && (
        <div className="stage-spine-trash">
          <button type="button" className="stage-chapter" aria-haspopup="dialog" onClick={onTrash}>
            <Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />
            <span className="stage-chapter-title">{text(`回收站（${trashCount}）`, `Trash (${trashCount})`, `ゴミ箱（${trashCount}）`)}</span>
          </button>
        </div>
      )}

      <div className="stage-spine-label stage-spine-label--resources" aria-hidden="true">{text('作品资料', 'Reference', '作品の資料')}</div>
      <ul className="stage-resources" aria-label={text('作品资料', 'Reference', '作品の資料')}>
        {(Object.keys(RESOURCE_NAMES) as ResourcePage[]).map(page => {
          const Icon = RESOURCE_ICONS[page]
          return row(page, location?.kind === 'resource' && location.page === page, () => onResource(page), <>
            <Icon className="stage-row-icon" size={16} strokeWidth={1.75} aria-hidden="true" />
            <span className="stage-row-label">{text(...RESOURCE_NAMES[page])}</span>
          </>, { 'data-resource': page })
        })}
        <li className="stage-skills-group">
          <button
            type="button"
            className="stage-row stage-row--skills"
            aria-expanded={skillsExpanded}
            onClick={() => {
              setSkillsExpanded(prev => {
                const next = !prev
                if (next) void refreshSkills()
                return next
              })
            }}
          >
            <Sparkles className="stage-row-icon" size={16} strokeWidth={1.75} aria-hidden="true" />
            <span className="stage-row-label">{text('写作 Skills', 'Writing Skills', '執筆 Skills')}</span>
            <span className="stage-skills-meta">
              <span className="stage-row-meta">{skills.length > 0 ? `${enabledSkillCount} / ${skills.length}` : '0'}</span>
              <span className="stage-chevron" aria-hidden="true">
                {skillsExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </span>
            </span>
          </button>
          {skillsExpanded && (
            <ul className="stage-skills-sublist" aria-label={text('全部写作 Skills', 'All writing skills', 'すべての執筆 Skills')}>
              {sortedSkills.length === 0 ? (
                <li className="stage-skills-empty">{text('暂无可用 Skill', 'No skills available', '利用可能な Skill はありません')}</li>
              ) : sortedSkills.map(skill => {
                const activeStages = WRITING_SKILL_STAGES.filter(stage => getStageSkillIds(skillBindings, stage).includes(skill.skillId))
                const enabled = activeStages.length > 0
                return (
                  <li key={skill.skillId}>
                    <button
                      type="button"
                      className="stage-skills-subitem"
                      data-enabled={enabled ? 'true' : 'false'}
                      aria-current={selectedSkillId === skill.skillId && !settingsOpen ? 'page' : undefined}
                      title={localizedSkillLabel(skill, text)}
                      onClick={() => {
                        void refreshSkills()
                        useStageStore.setState({ selectedSkillId: skill.skillId })
                      }}
                    >
                      <span className="stage-skills-dot" data-enabled={enabled ? 'true' : 'false'} aria-hidden="true" />
                      <span className="stage-skills-name">{localizedSkillLabel(skill, text)}</span>
                      {enabled && (
                        <span className="stage-skills-tag">
                          {activeStages.map(stage => stageShortCopy(text, stage)).join('·')}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
              <li>
                <button
                  type="button"
                  className="stage-skills-manage"
                  onClick={() => { clearSkill(); onSettings() }}
                >
                  <span>{text('管理绑定', 'Manage bindings', '割り当てを管理')}</span>
                  <ChevronRight size={12} aria-hidden="true" />
                </button>
              </li>
            </ul>
          )}
        </li>
      </ul>

      <div className="stage-spine-foot">
        <SpinePrompt stages={stages} />
        <button type="button" className="stage-row" aria-current={settingsOpen ? 'page' : undefined} onClick={() => { clearSkill(); onSettings() }}>
          <Settings className="stage-row-icon" size={16} strokeWidth={1.75} aria-hidden="true" />
          <span className="stage-row-label">{text('设置', 'Settings', '設定')}</span>
        </button>
      </div>
    </nav>
  )
}
