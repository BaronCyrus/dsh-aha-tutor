import { useEffect, useRef } from 'react'

// A box to tick for something with parts: a dash while only some of them are
// picked ('some'), ticked once all are ('all'). It keeps its clicks from what
// it stands in.
export function Tick({ state, label, disabled = false, onChange }) {
  const box = useRef(null)
  useEffect(() => { if (box.current) box.current.indeterminate = state === 'some' }, [state])
  return <input ref={box} type="checkbox" className="aha-check aha-tick" checked={state === 'all'} disabled={disabled} aria-label={label} onClick={event => event.stopPropagation()} onChange={onChange} />
}
