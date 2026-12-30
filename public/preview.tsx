import { t } from './locale.js'
import React from 'react'
import { routeGraph, width, height, shapeScale, graphBounds, labelLines, iconLabelBox } from './routing.js'
import { edgePaint, itemPaint, outline } from './graph.js'

export function Preview({ doc, pixels, routes }: {
  doc: any
  pixels?: { width: number; height: number }
  routes?: ReturnType<typeof routeGraph>
}) {
  const id = React.useId().replaceAll(':', '')
  if (!pixels && !doc?.nodes?.length) return <span className="empty">{t('Blank canvas')}</span>
  const paths = routes ?? routeGraph(doc)
  const { lines, markers } = edgePaint(doc.edges, id, -1, doc.canvasColor)
  const { x, y, w, h } = graphBounds(doc, 30, paths)
  function renderNode(n: any) {
    const paint = itemPaint(n, doc.canvasColor)
    const lines = labelLines(n)
    const backing = iconLabelBox(n, lines, doc.canvasColor)
    return (
      <g key={n.id} transform={`translate(${n.x} ${n.y})`}>
        {n.type === 'image' ? (
          <image xlinkHref={n.src} x={-width(n)} y={-height(n)} width={2 * width(n)} height={2 * height(n)} />
        ) : (
          <g
            transform={shapeScale(n)}
            stroke={paint.stroke}
            strokeWidth={n.weight || 1.5}
            strokeDasharray={n.dash ? '7 4' : undefined}
            fill={n.color}
            fillOpacity={n.fillOpacity}
            dangerouslySetInnerHTML={{ __html: outline(n) }}
          />
        )}
        {backing && <rect {...backing} rx={3} />}
        {lines.map(({ text, x, y, anchor, style }, index) => (
          <text key={index} textAnchor={anchor} x={x} y={y} fill={style.ink || paint.ink}
            fontSize={style.size || 15} fontWeight={style.bold ? 'bold' : 'normal'}
            fontFamily={n.font || 'Microsoft YaHei'} fontStyle={n.italic ? 'italic' : 'normal'}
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
        {markers.map(({ id, refX, d, fill, stroke }) => (
          <marker key={id} id={id} viewBox="0 0 10 10" refX={refX} refY="5"
            markerWidth="6" markerHeight="6" orient="auto">
            <path d={d} fill={fill} stroke={stroke} strokeWidth={1.5} />
          </marker>
        ))}
      </defs>
      {doc.nodes.filter((n: any) => n.behind).map(renderNode)}
      {doc.edges.map((e: any, i: number) => (
        <path key={i} d={paths[i].path} stroke={lines[i].color} strokeWidth={e.weight || 1.5}
          strokeLinejoin="round" strokeDasharray={e.dash ? '7 4' : undefined}
          markerStart={lines[i].start} markerEnd={lines[i].end} fill="none" />
      ))}
      {paths.map(({ arcs }, i) => arcs && (
        <g key={i} fill="none">
          <path d={arcs} stroke={doc.canvasColor || '#ffffff'} strokeWidth={(doc.edges[i].weight || 1.5) + 4} />
          <path d={arcs} stroke={lines[i].color} strokeWidth={doc.edges[i].weight || 1.5} />
        </g>
      ))}
      {doc.edges.map((e: any, i: number) => {
        const { center, label } = paths[i]
        if (!label) return null
        return (
          <g key={i}>
            <rect {...label} fill={doc.canvasColor || '#ffffff'} rx={3} />
            <text x={center.x} y={center.y + (e.size || 15) * 0.34} textAnchor="middle"
              fontSize={e.size || 15} fill={lines[i].ink} fontFamily={e.font || 'Microsoft YaHei'}
              fontStyle={e.italic ? 'italic' : 'normal'} textDecoration={e.underline ? 'underline' : 'none'}
              fontWeight={e.bold ? 'bold' : 'normal'}>{e.label}</text>
          </g>
        )
      })}
      {doc.nodes.filter((n: any) => !n.behind).map(renderNode)}
    </svg>
  )
}
