// Nori Fold components. Geometry and colours come from the canonical brand module in brand/.
import { NORI_FOLD, NORI_FOLD_MARK, NORI_FOLD_MASCOT } from '../../brand/nori-fold.ts'

export function NoriMark({ size = 28, className = '', label = 'tickumami' }: { size?: number; className?: string; label?: string }) {
  const { ink, cream } = NORI_FOLD.colours
  const { rx, rice, nori, tick } = NORI_FOLD_MARK
  return (
    <svg
      className={`brand-mark ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
    >
      <rect width="64" height="64" rx={rx} fill={ink} />
      <path fill={cream} d={rice} />
      <rect x={nori.x} y={nori.y} width={nori.width} height={nori.height} rx={nori.rx} fill={ink} />
      <path transform={`translate(${tick.x} ${tick.y})`} d={tick.d} fill="none" stroke="#FFFFFF" strokeWidth={tick.width} strokeLinecap="round" />
    </svg>
  )
}

export function Wordmark({ className = '' }: { className?: string }) {
  return <span className={`wordmark ${className}`.trim()}>tickumami</span>
}

export function BrandLockup({ size = 26, className = '' }: { size?: number; className?: string }) {
  return (
    <span className={`brand-lockup ${className}`.trim()}>
      <NoriMark size={size} label="" />
      <Wordmark />
    </span>
  )
}

export function NoriMascot({
  size = 140,
  happy = false,
  backing = true,
  className = '',
}: {
  size?: number
  happy?: boolean
  backing?: boolean
  className?: string
}) {
  const { ink, orange, cream, mint } = NORI_FOLD.colours
  const m = NORI_FOLD_MASCOT
  return (
    <svg
      className={`nori-mascot ${className}`.trim()}
      width={size}
      height={Math.round((size * 220) / 280)}
      viewBox={m.viewBox}
      role="img"
      aria-label="Nori Fold onigiri mascot"
    >
      {backing && <circle cx="0" cy={m.backing.cy} r={m.backing.r} fill={mint} />}
      <ellipse cy={m.shadow.cy} rx={m.shadow.rx} ry={m.shadow.ry} fill={ink} opacity={m.shadow.opacity} />
      <g stroke={ink} strokeLinejoin="round" strokeLinecap="round" fill="none" strokeWidth={m.bodyStrokeWidth}>
        <path strokeWidth={m.legStrokeWidth} d={m.legs} />
        <g strokeWidth={m.armStrokeWidth}>
          <path d={happy ? m.armsHappy : m.armsRest} />
        </g>
        {happy && <path stroke={orange} d={m.sparkles} />}
        <path fill={cream} d={m.rice} />
        <path fill={ink} d={m.nori} />
        <circle cy={m.umeboshi.cy} r={m.umeboshi.r} fill={orange} stroke="none" />
        <path d={m.tick} stroke="#FFFFFF" />
        <g transform={`translate(0 ${m.faceY})`}>
          <path strokeWidth={m.eyeStrokeWidth} d={happy ? m.eyesHappy : m.eyesRest} />
          <path d={m.mouth} strokeWidth={m.mouthStrokeWidth} />
        </g>
      </g>
    </svg>
  )
}
