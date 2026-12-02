import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

// Runs `open(fromJob)` once when a page is opened from a Workflow job
// ("Create from this job"), then clears the router state so a refresh or the
// back button doesn't open the form again.
export function useFromJob(open) {
  const location = useLocation();
  const navigate = useNavigate();
  const done = useRef(false);
  useEffect(() => {
    const fromJob = location.state?.fromJob;
    if (!fromJob || done.current) return;
    done.current = true;
    navigate(location.pathname, { replace: true, state: null });
    open(fromJob);
  }, [location.state]);
}
