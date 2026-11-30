import React, { useEffect, useState } from 'react';

interface NotchEyesProps {
  lookX: number; // -1..1
  lookY: number; // -1..1
  excited: boolean;
  accentRgb: [number, number, number];
}

export const NotchEyes: React.FC<NotchEyesProps> = ({
  lookX,
  lookY,
  excited,
  accentRgb,
}) => {
  const [blinking, setBlinking] = useState(false);

  useEffect(() => {
    let alive = true;
    let t1 = 0;
    let t2 = 0;

    const scheduleBlink = () => {
      const wait = 2600 + Math.random() * 3800;
      t1 = window.setTimeout(() => {
        if (!alive) return;
        setBlinking(true);
        t2 = window.setTimeout(() => {
          if (!alive) return;
          setBlinking(false);
          // Occasional double-blink for organic personality
          if (Math.random() < 0.24) {
            t1 = window.setTimeout(() => {
              if (!alive) return;
              setBlinking(true);
              t2 = window.setTimeout(() => {
                if (!alive) return;
                setBlinking(false);
                scheduleBlink();
              }, 115);
            }, 145);
          } else {
            scheduleBlink();
          }
        }, 125);
      }, wait);
    };

    scheduleBlink();
    return () => {
      alive = false;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  const [r, g, b] = accentRgb;
  const dx = Math.max(-3.2, Math.min(3.2, lookX * 3.2));
  const dy = Math.max(-1.6, Math.min(1.8, lookY * 1.6));

  const eyeStyle: React.CSSProperties = {
    width: excited ? '8.5px' : '7.5px',
    height: blinking ? '1.8px' : excited ? '11.5px' : '10.5px',
    borderRadius: blinking ? '999px' : '50%',
    background: '#ffffff',
    boxShadow: `0 0 5px 1px rgba(${Math.min(255, r + 60)}, ${Math.min(255, g + 80)}, 255, 0.8), 0 0 13px 3px rgba(${r}, ${g}, ${b}, 0.42)`,
    transition: 'height 0.1s ease, width 0.18s ease, transform 0.18s ease',
    transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`,
  };

  return (
    <div className="flex items-center justify-center gap-3.5 pointer-events-none">
      <span style={eyeStyle} />
      <span style={eyeStyle} />
    </div>
  );
};
