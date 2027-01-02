// A course outline drawn as a mind map (mindmap.js) on a canvas that pans and
// zooms (MapCanvas.jsx). While a blueprint is being written (`live`), new nodes
// grow in and the view follows the newest one until the learner moves it;
// once written, the whole map is shown, or the beginning of one too large to
// read whole. onPick(key): a lesson was chosen.

import { useMemo } from 'react'

import { openRect } from './board/camera.js'
import { useApp } from './hooks.js'
import { MapCanvas } from './MapCanvas.jsx'
import { layoutMindMap } from './mindmap.js'

export function BlueprintMap({ tree, live = false, onPick, renderMeta }) {
  const { t } = useApp()
  const map = useMemo(() => layoutMindMap(tree), [tree])
  return <MapCanvas map={map} opening={openRect} refit follow={live ? map.last : null}>
    {nodes => nodes.map(node => {
      const pick = onPick && node.level === 3
      return <div key={node.key} className="aha-mapNode" data-level={node.level} data-pick={pick ? node.key : undefined} onClick={pick ? () => onPick(node.key) : undefined}
        style={{ left: node.x, top: node.y, width: node.w, minHeight: node.h }} title={pick ? t('mapPick') : undefined}>
        <span className="aha-mapTitle">{node.title}</span>
        {node.meta && renderMeta ? <span className="aha-mapMeta">{renderMeta(node.meta)}</span> : null}
      </div>
    })}
  </MapCanvas>
}
