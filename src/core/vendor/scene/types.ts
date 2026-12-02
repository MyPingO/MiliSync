export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export interface ObjectTransform {
  position: Vector3;
  rotation: Vector3;
  scale: Vector3;
}

export interface ObjectTransformPatch {
  position?: Partial<Vector3>;
  rotation?: Partial<Vector3>;
  scale?: Partial<Vector3>;
}

export interface SceneObject {
  entityId: string;
  assetId: string | null;
  name: string | null;
  transform: ObjectTransform | null;
}

export type DecorationSource = "gil" | "gia-primary" | "gia-dependency";

export interface SceneDecoration {
  decorationId: string;
  instanceId: string;
  source: DecorationSource;
  assetId: string | null;
  name: string | null;
  parentEntityId: string | null;
  transformSpace: "parent-local" | "unresolved";
  transform: ObjectTransform | null;
  transformSupport: PlacementSupport;
  worldTransform: ObjectTransform | null;
  worldTransformReason: string | null;
}

export class SceneFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SceneFormatError";
  }
}

export interface ObjectPlacementOptions {
  transform?: ObjectTransformPatch;
  name?: string;
  newEntityId?: string;
}

export interface GiaPlacementOptions extends ObjectPlacementOptions {
  sourceEntityId?: string;
}

export interface PlacementSupport {
  supported: boolean;
  reason: string | null;
}
