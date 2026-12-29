import { t } from './locale.js'
import React from 'react'
import { route, width, height, shapeScale, graphBounds, labelLines } from './routing.js'
import { outline } from './graph.js'

export function Preview({ doc, pixels }: { doc: any; pixels?: { width: number; height: number } }) {
  const id = React.useId().replaceAll(':', '')
  if (!pixels && !doc?.nodes?.length) return <span className="empty">{t('Blank canvas')}</span>
  const nodes = new Map<string, any>(doc.nodes.map((n: any) => [n.id, n]))
  const { x, y, w, h } = graphBounds(doc)
  function renderNode(n: any) {
    return (
      <g key={n.id} transform={`translate(${n.x} ${n.y})`}>
        {n.type === 'image' ? (
          <image xlinkHref={n.src} x={-width(n)} y={-height(n)} width={2 * width(n)} height={2 * height(n)} />
        ) : (
          <g
            transform={shapeScale(n)}
            stroke={n.stroke || '#6985ac'}
            strokeWidth={n.weight || 1.5}
            strokeDasharray={n.dash ? '7 4' : undefined}
            fill={n.color}
            fillOpacity={n.fillOpacity}
            dangerouslySetInnerHTML={{ __html: outline(n) }}
          />
        )}
        {labelLines(n).map(({ text, x, y, anchor, style }, index) => (
          <text key={index} textAnchor={anchor} x={x} y={y} fill={style.ink || '#1a3049'}
            fontSize={style.size || 15} fontWeight={style.bold ? 'bold' : 'normal'}
            fontFamily={n.font} fontStyle={n.italic ? 'italic' : 'normal'}
            textDecoration={n.underline ? 'underline' : 'none'}>{text}</text>
        ))}
      </g>
    )
  }
  return (
    <svg xmlns="http://www.w3.org/2000/svg" xmlnsXlink="http://www.w3.org/1999/xlink"
      width={pixels?.width ?? '100%'} height={pixels?.height ?? '100%'}
      style={{ background: doc.canvasColor }} viewBox={[x, y, w, h].join(' ')}>
      <defs>
        <marker
          id={id}
          viewBox="0 0 10 10"
          refX="10"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto"
        >
          <path d="M0 0L10 5L0 10Z" fill={pixels ? '#596d86' : 'context-stroke'} />
        </marker>
        <marker id={id + '-start'} viewBox="0 0 10 10" refX="0" refY="5"
          markerWidth="6" markerHeight="6" orient="auto">
          <path d="M10 0L0 5L10 10Z" fill={pixels ? '#596d86' : 'context-stroke'} />
        </marker>
      </defs>
      {doc.nodes.filter((n: any) => n.behind).map(renderNode)}
      {doc.edges.map((e: any, i: number) => {
        const r = route(nodes.get(e.from), nodes.get(e.to), e, undefined, doc.nodes)
        return (
          <g key={i}>
            <path
              d={r.path}
              stroke={e.stroke || '#596d86'}
              strokeWidth={e.weight || 1.5}
              strokeDasharray={e.dash ? '7 4' : undefined}
              markerStart={e.arrow === 'both' ? 'url(#' + id + '-start)' : undefined}
              fill="none"
              markerEnd={e.arrow === 'none' ? '' : 'url(#' + id + ')'}
            />
            <text x={r.center.x} y={r.center.y + 5} textAnchor="middle" fontSize={e.size || 15} fill={e.ink || "#263446"}
              stroke="white" strokeWidth={6} paintOrder="stroke" fontWeight={e.bold ? 'bold' : 'normal'}>
              {e.label}
            </text>
          </g>
        )
      })}
      {doc.nodes.filter((n: any) => !n.behind).map(renderNode)}
    </svg>
  )
}
