import { Bookmark, RotateCcw, Wand2 } from 'lucide-react'
import { useState } from 'react'
import { Badge, Button, Callout, PageHeader, Section, SegmentedControl, StatCard } from '../ui'

// 디자인 시스템 견본(/design-system — '/design'은 저장소 design/ 폴더와 같은 이름이라 서버가 막는다) — 토큰과 공용 부품을 한 화면에서 확인한다. 메뉴에는 없고 주소로만 연다.
// 화면을 새로 만들 때 여기 있는 부품만 쓴다(docs/DESIGN.md §디자인 시스템).

const COLORS: [string, string][] = [
  ['--background', '바탕'],
  ['--foreground', '글자'],
  ['--muted-foreground', '보조 글자'],
  ['--border', '선'],
  ['--accent', '마우스 올림·선택 면'],
  ['--primary', '주 동작'],
  ['--warning', '경고(행동을 바꿔야 할 때만)'],
  ['--destructive', '위험·오류'],
  ['--chart-1', '차트 주 시리즈'],
  ['--chart-2', '차트 기준·보조선'],
  ['--chart-3', '차트 안내선·러그'],
  ['--grade-1', '등급 매우 낮음'],
  ['--grade-2', '등급 낮음'],
  ['--grade-3', '등급 보통'],
  ['--grade-4', '등급 높음'],
  ['--grade-5', '등급 매우 높음'],
]

const TYPE: [string, string, string][] = [
  ['--fs-h1', '쪽 제목', '30px · 700'],
  ['--fs-section', '구역 제목', '20px · 600'],
  ['--fs-title', '카드 제목', '18px · 600'],
  ['--fs-body', '본문', '17px · 400'],
  ['--fs-label', '이름표·보조·단추', '15px · 500'],
  ['--fs-tick', '그래프 눈금·범례·사이드바 묶음 이름표', '14px'],
]

export function DesignSystemPage() {
  const [curve, setCurve] = useState<'linear' | 'nonlinear' | 'aicc'>('linear')
  return (
    <div className="design-page">
      <PageHeader
        title="디자인 시스템"
        description="토큰(색·글자·모서리)과 공용 부품입니다. 모든 화면은 이 부품으로 그립니다."
        actions={<Button variant="primary"><Bookmark size={16} aria-hidden="true" />주 동작</Button>}
      />

      <Section title="색" description="무채색 + 의미 색(경고·위험) + 차트 한 계열 + 등급 5색.">
        <div className="design-swatches">
          {COLORS.map(([token, label]) => (
            <div className="design-swatch" key={token}>
              <span style={{ background: `var(${token})` }} aria-hidden="true" />
              <strong>{label}</strong>
              <code>{token}</code>
            </div>
          ))}
        </div>
      </Section>

      <Section title="글자" description="크기 5단계, 굵기 3단계(400·500·600).">
        <div className="design-type">
          {TYPE.map(([token, label, spec]) => (
            <div key={token}>
              <code>{token} · {spec}</code>
              <span style={{ fontSize: `var(${token})`, fontWeight: token === '--fs-h1' ? 700 : token === '--fs-label' ? 500 : token === '--fs-body' || token === '--fs-tick' ? 400 : 600 }}>{label} 토양건강성 지수 50.7</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="단추" description="주 동작은 화면당 하나. 초기화·전체·해제 같은 보조 동작은 모두 낮은 단추.">
        <div className="design-row">
          <Button variant="primary">주 동작</Button>
          <Button variant="secondary"><Wand2 size={16} aria-hidden="true" />보조 동작</Button>
          <Button variant="ghost"><RotateCcw size={16} aria-hidden="true" />기본값</Button>
          <Button variant="destructive">삭제</Button>
          <Button variant="secondary" disabled>사용 불가</Button>
          <Button variant="secondary" size="sm">작은 단추</Button>
        </div>
      </Section>

      <Section title="선택" description="하나만 고르는 선택은 모두 같은 선택 단추.">
        <SegmentedControl
          label="점수 함수(견본)"
          value={curve}
          onChange={setCurve}
          options={[
            { key: 'linear', label: '선형' },
            { key: 'nonlinear', label: '비선형' },
            { key: 'aicc', label: 'AICc 자동' },
          ]}
        />
      </Section>

      <Section title="배지·안내" description="노랑은 사용자가 행동을 바꿔야 할 때만 씁니다.">
        <div className="design-row">
          <Badge>기본</Badge>
          <Badge tone="success">적용됨</Badge>
          <Badge tone="warning">중복(용적밀도)</Badge>
          <Badge tone="destructive">오류</Badge>
        </div>
        <div style={{ display: 'grid', gap: 8, marginTop: 16 }}>
          <Callout title="정보">대표지표 6개를 3 점수화로 넘겼습니다.</Callout>
          <Callout tone="warning" title="경고">결측이 있는 10개 포장은 분석에서 뺐습니다.</Callout>
          <Callout tone="destructive" title="오류">자료를 불러오지 못했습니다.</Callout>
        </div>
      </Section>

      <Section title="숫자 카드">
        <div className="docs-cards">
          <StatCard label="자료" value="제공 자료 · 밭" hint="전국 유기농 밭 연구자료" />
          <StatCard label="완전사례" value="814포장" hint="전체 824행 · 권역 8" />
          <StatCard label="지표" value="21개" hint="점수화 대상 21개" />
        </div>
      </Section>
    </div>
  )
}
