// App state with undo/redo.
//
// `state.model` is the structure (persisted, undoable). Everything else
// (selection, tool, view, settings) is UI state.
// Every change to the model goes through commit() so it can be undone.

const HISTORY_LIMIT = 200;

/** Truss selection: a joint or a member that is still in the model. */
const trussHas = (model, sel) => (sel.kind === 'joint' ? model.joints : model.members).some((o) => o.id === sel.id);

export function createStore({ model, view, settings = {}, toolOptions, exists = trussHas }) {
  const state = {
    model,
    selection: null, // { kind, id }: truss 'joint' | 'member', beam 'support' | 'load'
    tool: 'select',
    view,
    settings: { snap: true, grid: 1, jointLabels: true, memberLabels: false, memberLengths: true, angles: true, forceLabels: true, deflected: false, ...settings },
    toolOptions: toolOptions ?? { supportType: 'pin', Fx: 0, Fy: -10 },
    panelTab: 'properties', // 'properties' | 'results' | 'working'
    cut: null, // method-of-sections line { x1, y1, x2, y2, side } in world units
  };

  const undoStack = [];
  const redoStack = [];
  const listeners = new Set();
  let live = null;
  let revision = 0;

  const emit = (type) => {
    if (type === 'model') revision++;
    for (const fn of listeners) fn(type);
  };

  function pruneSelection() {
    const sel = state.selection;
    if (sel && !exists(state.model, sel)) state.selection = null;
  }

  function pushHistory(label, snapshot) {
    undoStack.push({ label, model: snapshot });
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
    redoStack.length = 0;
  }

  return {
    state,

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /** Change UI state (not undoable). */
    set(patch) {
      Object.assign(state, patch);
      pruneSelection();
      emit('ui');
    },

    /** Apply an undoable change. If `mutate` throws, the model is restored. */
    commit(label, mutate) {
      const snapshot = structuredClone(state.model);
      try {
        const result = mutate(state.model);
        pushHistory(label, snapshot);
        pruneSelection();
        emit('model');
        return result;
      } catch (err) {
        state.model = snapshot;
        pruneSelection();
        emit('model');
        throw err;
      }
    },

    /** Continuous edits (dragging a joint) become one undo step. */
    beginLive(label) {
      live = { label, snapshot: structuredClone(state.model) };
    },
    liveUpdate(mutate) {
      mutate(state.model);
      emit('model');
    },
    endLive() {
      if (!live) return;
      const { label, snapshot } = live;
      live = null;
      if (JSON.stringify(snapshot) !== JSON.stringify(state.model)) pushHistory(label, snapshot);
      emit('model');
    },

    /** Replace the whole model (new / open / example). Undoable. */
    replaceModel(model, label) {
      pushHistory(label, structuredClone(state.model));
      state.model = model;
      state.selection = null;
      emit('model');
    },

    undo() {
      const entry = undoStack.pop();
      if (!entry) return null;
      redoStack.push({ label: entry.label, model: structuredClone(state.model) });
      state.model = entry.model;
      pruneSelection();
      emit('model');
      return entry.label;
    },

    redo() {
      const entry = redoStack.pop();
      if (!entry) return null;
      undoStack.push({ label: entry.label, model: structuredClone(state.model) });
      state.model = entry.model;
      pruneSelection();
      emit('model');
      return entry.label;
    },

    /** How many undo steps there are now; see rollback(). */
    get depth() {
      return undoStack.length;
    },

    /** Quietly drop the changes made since the undo depth was `depth` (a pinch's first finger). */
    rollback(depth) {
      if (undoStack.length <= depth) return;
      state.model = undoStack[depth].model;
      undoStack.length = depth;
      pruneSelection();
      emit('model');
    },

    /** Increases on every model change; used to cache the analysis. */
    get revision() {
      return revision;
    },
    get canUndo() {
      return undoStack.length > 0;
    },
    get canRedo() {
      return redoStack.length > 0;
    },
  };
}
