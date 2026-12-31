import React from 'react';
import { ALL_RIG_BONE_KEYS, TrackingStats } from '../motion/types';

interface ViewportHUDProps {
  modelName: string;
  mappedCount: number;
  stats: TrackingStats;
  rootPos: { x: number; y: number; z: number };
}

export const ViewportHUD: React.FC<ViewportHUDProps> = React.memo(
  ({ modelName, mappedCount, stats, rootPos }) => {
    return (
      <div className="viewport-hud">
        <div className="hud-pill">
          <span>Model</span>
          <strong>{modelName}</strong>
          <span className="hud-mono">
            {mappedCount}/{ALL_RIG_BONE_KEYS.length} bones
          </span>
        </div>
        <div className="hud-pill">
          <span>Tracking</span>
          <span className="hud-mono">{stats.visibleJoints}/33 joints</span>
          <span>·</span>
          <span className="hud-mono">{Math.round(stats.confidence * 100)}% conf</span>
        </div>
        <div className="hud-pill">
          <span>Face / Hands</span>
          <span className="hud-mono">
            {stats.faceVisible ? 'eyes' : '—'} · {stats.handsDetected ?? 0} hands ·{' '}
            {stats.fingersTracked ?? 0} fingers
          </span>
          {stats.predicted && <span className="hud-mono">· predicted</span>}
        </div>
        <div className="hud-pill">
          <span>Position</span>
          <span className="hud-mono">
            X {rootPos.x.toFixed(2)} · Y {rootPos.y.toFixed(2)} · Z {rootPos.z.toFixed(2)}m
          </span>
        </div>
      </div>
    );
  }
);

ViewportHUD.displayName = 'ViewportHUD';
