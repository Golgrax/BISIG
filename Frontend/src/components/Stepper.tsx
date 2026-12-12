import React, { Children, isValidElement, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';

export interface StepProps {
  label: string;
  children: React.ReactNode;
}

/** Single step wrapper inside <Stepper>. */
export const Step: React.FC<StepProps> = ({ children }) => <>{children}</>;

interface StepperProps {
  children: React.ReactNode;
  index?: number;
  onStepChange?: (index: number) => void;
  showNav?: boolean;
  onComplete?: () => void;
  canAdvance?: (index: number) => boolean;
  nextLabel?: string;
  backLabel?: string;
  finishLabel?: string;
}

/** Interactive multi-step container with smooth height adjustment and horizontal transitions. */
const Stepper: React.FC<StepperProps> = ({
  children,
  index: controlledIndex,
  onStepChange,
  showNav = true,
  onComplete,
  canAdvance = () => true,
  nextLabel = 'Next step',
  backLabel = 'Back',
  finishLabel = 'Open Translator',
}) => {
  const steps = Children.toArray(children).filter(isValidElement) as React.ReactElement<StepProps>[];
  const [ownIndex, setOwnIndex] = useState(0);
  const index = controlledIndex ?? ownIndex;
  const [height, setHeight] = useState<number>();
  const panelRef = useRef<HTMLDivElement>(null);
  const last = steps.length - 1;

  const lastIndex = useRef(index);
  const direction = useRef<'forward' | 'back'>('forward');
  if (index !== lastIndex.current) {
    direction.current = index > lastIndex.current ? 'forward' : 'back';
    lastIndex.current = index;
  }

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const observer = new ResizeObserver(() => setHeight(panel.offsetHeight));
    observer.observe(panel);
    setHeight(panel.offsetHeight);
    return () => observer.disconnect();
  }, [index]);

  const goTo = (next: number) => {
    if (controlledIndex === undefined) setOwnIndex(next);
    onStepChange?.(next);
  };

  return (
    <div className="bsg-stepper">
      <ol className="bsg-stepper__track">
        {steps.map((step, i) => {
          const state = i < index ? 'done' : i === index ? 'current' : 'todo';
          return (
            <li key={step.props.label} className={`bsg-stepper__item is-${state}`}>
              {i > 0 && <span className="bsg-stepper__sep" aria-hidden="true" />}
              <button
                type="button"
                className="bsg-stepper__chip"
                onClick={() => goTo(i)}
                aria-current={state === 'current' ? 'step' : undefined}
              >
                <i>{state === 'done' ? <Check size={13} strokeWidth={2.6} aria-hidden="true" /> : i + 1}</i>
                <span>{step.props.label}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="bsg-stepper__viewport" style={{ height }}>
        <div
          ref={panelRef}
          key={index}
          className={`bsg-stepper__panel is-${direction.current}`}
          role="group"
          aria-label={`Step ${index + 1} of ${steps.length}: ${steps[index]?.props.label}`}
        >
          {steps[index]}
        </div>
      </div>

      {showNav && (
        <div className="bsg-stepper__nav">
          <button
            type="button"
            onClick={() => goTo(index - 1)}
            className="btn btn-ghost btn-sm"
            style={index === 0 ? { visibility: 'hidden' } : undefined}
          >
            <ArrowLeft size={15} aria-hidden="true" /> {backLabel}
          </button>
          <button
            type="button"
            onClick={() => (index === last ? onComplete?.() : goTo(index + 1))}
            disabled={!canAdvance(index)}
            className="btn btn-primary btn-sm"
          >
            {index === last ? finishLabel : nextLabel}
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
};

export default Stepper;
