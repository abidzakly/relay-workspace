import { createContext, useContext } from 'react';
import type { ViewerSource } from './store';

/**
 * Where the diffs on this page come from, so any file header can open that file in the code viewer. Pages that
 * know their MR or compare provide it; elsewhere (and inside the viewer itself) it is null and no button shows.
 */
export const ViewerSourceContext = createContext<ViewerSource | null>(null);
export const useViewerSource = () => useContext(ViewerSourceContext);
