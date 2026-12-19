import { useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ArrowLeft, Check, Copy, Settings } from 'lucide-react'
import { WRITING_SKILL_STAGES, type WritingSkillStage } from '../../shared/writing-skills'
import type { LocalizedText } from '../../i18n/core'
import { useLocaleStore } from '../../stores/locale-store'
import type { LoadedSkill } from '../../services/agent/skill-registry'
import { getStageSkillIds, type WritingSkillBindingsMap } from '../../services/agent/writing-skill-bindings'
import { Button } from '../ui/Button'

export const STAGE_COPY: Record<WritingSkillStage, readonly [string, string, string]> = {
  planning: ['设定与规划', 'Planning', '設定と計画'],
  drafting: ['章节正文', 'Chapter drafting', '章の本文'],
  review: ['AI 审稿', 'AI review', 'AIレビュー'],
  refinement: ['修稿与定稿前润色', 'Revision and pre-final polish', '改稿と定稿前の推敲'],
}

export const STAGE_SHORT_COPY: Record<WritingSkillStage, readonly [string, string, string]> = {
  planning: ['规划', 'Plan', '計画'],
  drafting: ['正文', 'Draft', '本文'],
  review: ['审稿', 'Review', '審査'],
  refinement: ['修稿', 'Polish', '推敲'],
}

export const SOURCE_COPY = {
  builtin: ['内置', 'Built-in', '組み込み'],
  user: ['用户', 'User', 'ユーザー'],
  project: ['项目', 'Project', 'プロジェクト'],
} as const

export const REASON_COPY: Record<string, readonly [string, string, string]> = {
  'relative-reference': ['引用了未随 Skill 提供的文件', 'References files that are not included with the skill', 'Skill に含まれないファイルへの参照'],
  'script-dependency': ['依赖脚本', 'Requires scripts', 'スクリプトへの依存'],
  'hook-dependency': ['依赖 hook', 'Requires hooks', 'hook への依存'],
  'subagent-dependency': ['依赖子代理', 'Requires subagents', 'サブエージェントへの依存'],
  'tool-dependency': ['依赖工具调用', 'Requires tool calls', 'ツール呼び出しへの依存'],
  'content-too-large': ['内容超过 64 KiB', 'Content exceeds 64 KiB', '64 KiBを超える内容'],
  'bundle-damaged': ['安装的附带文件缺失或已被改动，请卸载后重新导入', 'Installed reference files are missing or changed; uninstall and import the skill again', 'インストールした付属ファイルが見つからないか、変更されています。アンインストールしてから再度インポートしてください。'],
}

const BUILTIN_SKILL_COPY: Record<string, { name: readonly [string, string]; description: readonly [string, string] }> = {
  'builtin:long-form-continuity': {
    name: ['Long-form Continuity and Scene Progression', '長編の連続性と場面展開'],
    description: ['Preserves author facts, causal chains, character state, and foreshadowing progress during planning and drafting.', '計画と執筆で、作者が定めた事実、因果関係、人物の状態、伏線の進み具合を保ちます。'],
  },
  'builtin:natural-prose-refinement': {
    name: ['Natural Prose Refinement', '自然な文章への推敲'],
    description: ['Reduces formulaic phrasing during revision so actions, sensory details, and sentence rhythm serve the characters and scene.', '改稿で型どおりの表現を減らし、人物や場面に合った動作、感覚描写、文のリズムに整えます。'],
  },
  'builtin:review-chapter': {
    name: ['Chapter Review', '章のレビュー'],
    description: ['Reviews a chapter for plot logic, character consistency, pacing, foreshadowing, and prose quality.', '指定した章のプロットの筋道、人物の一貫性、テンポ、伏線のつながりなどを総合的に確認します。'],
  },
  'builtin:brainstorm': {
    name: ['Creative Brainstorming', 'アイデアの発想'],
    description: ['Generates multiple creative directions and ideas for a chosen topic.', '指定したテーマについてブレインストーミングを行い、複数の方向性やアイデアを提案します。'],
  },
  'builtin:character-analysis': {
    name: ['Character Analysis', '人物分析'],
    description: ['Analyzes a character\'s personality, motivation, arc, and relationships in depth.', '指定した人物の性格、動機、成長の軌跡、人間関係を掘り下げます。'],
  },
  'builtin:continuity-check': {
    name: ['Continuity Check', '連続性のチェック'],
    description: ['Checks the novel for continuity and setting inconsistencies, contradictions, and omissions.', '作品の設定と展開の一貫性を確認し、矛盾や抜けを見つけます。'],
  },
  'builtin:writing-coach': {
    name: ['Writing Coach', '執筆コーチ'],
    description: ['Provides professional writing guidance and suggestions for improving prose.', '執筆技法を指導し、文章を磨くための具体的な改善案を示します。'],
  },
}

export function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`
}

export function skillLabel(skill: LoadedSkill): string {
  return skill.metadata.displayName ?? skill.metadata.name
}

export function localizedSkillLabel(skill: LoadedSkill, text: LocalizedText): string {
  const copy = BUILTIN_SKILL_COPY[skill.skillId]
  return copy ? text(skillLabel(skill), copy.name[0], copy.name[1]) : skillLabel(skill)
}

export function localizedSkillDescription(skill: LoadedSkill, text: LocalizedText): string {
  const copy = BUILTIN_SKILL_COPY[skill.skillId]
  return copy ? text(skill.metadata.description, copy.description[0], copy.description[1]) : skill.metadata.description
}

export function stageCopy(text: LocalizedText, stage: WritingSkillStage): string {
  const copy = STAGE_COPY[stage]
  return text(copy[0], copy[1], copy[2])
}

export function stageShortCopy(text: LocalizedText, stage: WritingSkillStage): string {
  const copy = STAGE_SHORT_COPY[stage]
  return text(copy[0], copy[1], copy[2])
}

interface SkillSheetViewProps {
  skill: LoadedSkill
  bindings: WritingSkillBindingsMap
  onBack?: () => void
  onManageBindings?: () => void
  embedded?: boolean
}

export function SkillSheetView({ skill, bindings, onBack, onManageBindings, embedded = false }: SkillSheetViewProps) {
  const text = useLocaleStore(state => state.text)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    setCopied(false)
  }, [skill.skillId])

  const copySkillContent = async () => {
    try {
      await navigator.clipboard.writeText(skill.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard errors
    }
  }

  const activeStages = WRITING_SKILL_STAGES.filter(stage => getStageSkillIds(bindings, stage).includes(skill.skillId))
  const enabled = activeStages.length > 0
  const damaged = skill.writingSkill.reasons.includes('bundle-damaged')
  const compatLabel = skill.writingSkill.compatible
    ? text('兼容', 'Compatible', '対応')
    : damaged
      ? text('已损坏', 'Damaged', '破損')
      : text('不兼容', 'Incompatible', '非対応')

  const statusPill = enabled
    ? `${text('已启用', 'Enabled', '有効')} · ${activeStages.map(stage => stageCopy(text, stage)).join(text('、', ', ', '、'))}`
    : `${text('未启用', 'Disabled', '未使用')} · ${formatBytes(skill.writingSkill.utf8Bytes)}`

  const paper = (
    <article className={embedded ? 'rounded-[var(--radius-sm)] bg-[var(--paper)] px-8 py-10 shadow-[var(--shadow-panel)] sm:px-12 sm:py-12' : 'stage-ch-page'}>
      {onBack && (
        <div className="mb-6">
          <Button variant="secondary" size="sm" onClick={onBack}>
            <ArrowLeft size={13} aria-hidden />
            {text('返回写作 Skills', 'Back to Writing Skills', '執筆 Skills に戻る')}
          </Button>
        </div>
      )}

      <header className="border-b border-[var(--rule)] pb-6">
        <div className="stage-ch-kicker">
          <span className="stage-ch-eyebrow">
            {text('写作 SKILL', 'WRITING SKILL', '執筆 SKILL')} · {text(SOURCE_COPY[skill.source][0], SOURCE_COPY[skill.source][1], SOURCE_COPY[skill.source][2])}
          </span>
        </div>

        <div className="stage-ch-titlerow items-center">
          <h1 className="stage-ch-title">{localizedSkillLabel(skill, text)}</h1>
          <span
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
              enabled
                ? 'border-[var(--ok)]/35 bg-[var(--ok)]/10 text-[var(--ok)]'
                : 'border-[var(--rule-strong)] bg-[var(--sunken)]/70 text-[var(--ink-2)]'
            }`}
          >
            {statusPill}
          </span>
        </div>

        <p className="mt-2 font-mono text-xs text-[var(--ink-3)]">{skill.metadata.name}</p>
      </header>

      <section
        aria-label={text('元信息摘要', 'Skill metadata', 'メタ情報')}
        className="mt-6 rounded-[var(--radius-panel)] border border-[var(--rule)] bg-[var(--sunken)]/55 px-5 py-4"
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--ink-2)]">
          <span>
            <strong className="font-medium text-[var(--ink)]">{text('定位 / 阶段', 'Stage', '使用工程')}：</strong>
            {enabled ? activeStages.map(stage => stageCopy(text, stage)).join(text('、', ', ', '、')) : text('未绑定阶段', 'Not bound', '未割り当て')}
          </span>
          <span>
            <strong className="font-medium text-[var(--ink)]">{text('来源与兼容', 'Source & status', '提供元と互換性')}：</strong>
            {text(SOURCE_COPY[skill.source][0], SOURCE_COPY[skill.source][1], SOURCE_COPY[skill.source][2])} ·{' '}
            <span className={skill.writingSkill.compatible ? 'text-[var(--ok)]' : 'text-[var(--warn)]'}>{compatLabel}</span>
          </span>
          <span>
            <strong className="font-medium text-[var(--ink)]">{text('版本 / 语言', 'Version / lang', '版 / 言語')}：</strong>
            {skill.metadata.version ?? '—'} / {skill.writingSkill.metadata.language}
          </span>
          <span>
            <strong className="font-medium text-[var(--ink)]">{text('体积', 'Size', 'サイズ')}：</strong>
            {formatBytes(skill.writingSkill.utf8Bytes)}
          </span>
        </div>

        {skill.metadata.description && (
          <p className="mt-3 text-xs leading-6 text-[var(--ink-2)]">
            {localizedSkillDescription(skill, text)}
          </p>
        )}

        {skill.filePath && (
          <p className="mt-2 break-all font-mono text-[0.7rem] text-[var(--ink-3)]" title={skill.filePath}>
            {skill.filePath}
          </p>
        )}

        {!skill.writingSkill.compatible && skill.writingSkill.reasons.length > 0 && (
          <p className="mt-3 rounded bg-[var(--warn)]/10 px-3 py-2 text-xs text-[var(--warn)]">
            {skill.writingSkill.reasons.map(reason => {
              const copy = REASON_COPY[reason]
              return copy ? text(copy[0], copy[1], copy[2]) : reason
            }).join(text('；', '; ', '、'))}
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => { void copySkillContent() }}>
            {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
            {copied ? text('已复制全文', 'Copied', 'コピー済み') : text('复制全文', 'Copy all', '全文をコピー')}
          </Button>
          {onManageBindings && (
            <Button variant="secondary" size="sm" onClick={onManageBindings}>
              <Settings size={13} aria-hidden />
              {text('前往设置管理绑定', 'Manage bindings in Settings', '設定で割り当てを管理')}
            </Button>
          )}
        </div>
      </section>

      <div className="prose-skill mt-8 space-y-3 text-[0.95rem] leading-8 text-[var(--ink)]">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            h1: ({ children }) => <h1 className="mt-8 border-b border-[var(--rule)] pb-2 font-[var(--font-display)] text-2xl font-semibold text-[var(--ink)]">{children}</h1>,
            h2: ({ children }) => <h2 className="mt-7 font-[var(--font-display)] text-xl font-semibold text-[var(--ink)]">{children}</h2>,
            h3: ({ children }) => <h3 className="mt-5 font-[var(--font-display)] text-base font-semibold text-[var(--ink-2)]">{children}</h3>,
            p: ({ children }) => <p className="text-[0.94rem] leading-8 text-[var(--ink)]">{children}</p>,
            ul: ({ children }) => <ul className="list-disc space-y-1.5 pl-6 text-[0.94rem] leading-7 text-[var(--ink)]">{children}</ul>,
            ol: ({ children }) => <ol className="list-decimal space-y-1.5 pl-6 text-[0.94rem] leading-7 text-[var(--ink)]">{children}</ol>,
            li: ({ children }) => <li className="leading-7">{children}</li>,
            strong: ({ children }) => <strong className="font-semibold text-[var(--ink)]">{children}</strong>,
            code: ({ children, className }) => {
              const isBlock = Boolean(className)
              return isBlock
                ? <code className="block overflow-x-auto rounded-lg border border-[var(--rule)] bg-[var(--sunken)]/70 p-4 font-mono text-xs leading-6 text-[var(--ink)]">{children}</code>
                : <code className="rounded bg-[var(--sunken)] px-1.5 py-0.5 font-mono text-[0.82em] text-[var(--ink)]">{children}</code>
            },
            pre: ({ children }) => <pre className="my-3 overflow-x-auto">{children}</pre>,
            blockquote: ({ children }) => <blockquote className="border-l-2 border-[var(--accent)]/50 pl-4 text-[0.9rem] leading-7 text-[var(--ink-2)]">{children}</blockquote>,
            table: ({ children }) => <div className="my-4 overflow-x-auto"><table className="w-full border-collapse text-sm">{children}</table></div>,
            th: ({ children }) => <th className="border border-[var(--rule)] bg-[var(--sunken)]/60 px-3 py-2 text-left font-medium text-[var(--ink)]">{children}</th>,
            td: ({ children }) => <td className="border border-[var(--rule)] px-3 py-2 text-[var(--ink)]">{children}</td>,
          }}
        >
          {skill.content}
        </ReactMarkdown>
      </div>
    </article>
  )

  if (embedded) return paper

  return (
    <div className="stage-ch">
      <div className="stage-ch-scroll">
        {paper}
      </div>
    </div>
  )
}
