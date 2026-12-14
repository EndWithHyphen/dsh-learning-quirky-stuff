import React, { useId, useRef, useState, useEffect, useMemo } from 'react';
import { diagramLayout } from './diagram-layout.js';

export default function StudyDiagram({ diagram }) {
  const marker = useId().replace(/:/g, ''),
    host = useRef(),
    [availableWidth, setAvailableWidth] = useState(800);
  useEffect(() => {
    const resize = () => {
      const width = host.current?.clientWidth;
      if (width) setAvailableWidth(width);
    };
    resize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(resize);
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  const layout = useMemo(() => diagramLayout(diagram, { availableWidth }), [diagram, availableWidth]);
  return (
    <figure className="sb-study-diagram" ref={host}>
      <h4>{diagram.title}</h4>
      <svg
        width={layout.width}
        height={layout.height}
        style={{ maxWidth: layout.width }}
        viewBox={'0 0 ' + layout.width + ' ' + layout.height}
        role="img"
        aria-label={diagram.title}
        data-layout-direction={layout.direction}
      >
        <defs>
          <marker
            id={marker}
            markerWidth="7"
            markerHeight="7"
            refX="6"
            refY="3.5"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path d="M0 0 L7 3.5 L0 7" fill="var(--sb-accent)" />
          </marker>
        </defs>
        {layout.edges.map((edge, i) => {
          const label = edge.label;
          return (
            <g key={i}>
              <path
                d={edge.points.map((p, j) => (j ? 'L' : 'M') + p.x + ' ' + p.y).join(' ')}
                stroke="var(--sb-accent)"
                strokeOpacity=".65"
                strokeWidth="1.4"
                fill="none"
                markerEnd={'url(#' + marker + ')'}
              />
              {!!edge.label.width && (
                <>
                  <rect
                    x={label.x - label.width / 2}
                    y={label.y - label.height / 2}
                    width={label.width}
                    height={label.height}
                    rx="4"
                    fill="var(--sb-bg)"
                  />
                  <text
                    x={label.x}
                    y={label.y - ((label.lines.length - 1) * label.lineHeight) / 2 + label.fontSize * 0.35}
                    textAnchor="middle"
                    fontSize={label.fontSize}
                    fill="var(--sb-muted)"
                  >
                    {label.lines.map((line, j) => (
                      <tspan key={j} x={label.x} dy={j ? label.lineHeight : 0}>
                        {line}
                      </tspan>
                    ))}
                  </text>
                </>
              )}
            </g>
          );
        })}
        {layout.nodes.map((p) => (
          <g key={p.id}>
            <rect
              data-diagram-node="true"
              x={p.x - p.width / 2}
              y={p.y - p.height / 2}
              width={p.width}
              height={p.height}
              rx="8"
              fill="var(--sb-panel)"
              stroke="var(--sb-line)"
            />
            <text
              x={p.x}
              y={p.y - ((p.lines.length - 1) * p.lineHeight) / 2 + p.fontSize * 0.35}
              textAnchor="middle"
              fill="var(--sb-ink)"
              fontSize={p.fontSize}
              fontWeight="550"
            >
              {p.lines.map((line, j) => (
                <tspan key={j} x={p.x} dy={j ? p.lineHeight : 0}>
                  {line}
                </tspan>
              ))}
            </text>
            <title>{p.detail || p.label}</title>
          </g>
        ))}
      </svg>
      {diagram.nodes.some((n) => n.detail) && (
        <details className="sb-diagram-details">
          <summary>图中节点说明</summary>
          {diagram.nodes
            .filter((n) => n.detail)
            .map((n) => (
              <p key={n.id}>
                <strong>{n.label}</strong> · {n.detail}
              </p>
            ))}
        </details>
      )}
    </figure>
  );
}
