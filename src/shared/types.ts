export type Point = { x: number; y: number }
export type Features = {
  walls: boolean
  objects: boolean
  doors: boolean
  windows: boolean
  lighting: boolean
  vision: boolean
  fog: boolean
  collision: boolean
  darkvision: boolean
  tokenLights: boolean
  shared: boolean
}
export type Barrier = {
  id: string
  a: Point
  b: Point
  kind: 'wall' | 'object' | 'door' | 'window'
  sight: boolean
  movement: boolean
  open: boolean
  locked: boolean
  secret: boolean
}
export type Lamp = { color: string; range: number; intensity: number; shadows: boolean; enabled: boolean }
export type Light = Point & Lamp & { id: string }
export type Senses = { vision: number; darkvision: number; light?: Lamp }
export type Environment = {
  features: Features
  snapWalls?: boolean
  ambient: string
  baked: boolean
  barriers: Barrier[]
  lights: Light[]
}
export type Fog = {
  explored: Record<string, string>
  revealed: string
  concealed: string
  partial?: Record<string, Record<number, number>>
}
export type Observer = Point & { id: string; range: number; dark: number }
export type Source = Point & Lamp & { pieceId?: string }
export type Optics = {
  walls: { a: Point; b: Point; sight: boolean; movement: boolean }[]
  observers: Observer[]
  lamps: Source[]
  daylight: boolean
  explored: string
  revealed: string
  concealed: string
}
export type MapCommand =
  | { type: 'snapWalls'; enabled: boolean; applyExisting?: boolean }
  | { type: 'environment'; features: Features; ambient: string; baked: boolean; backgroundId?: string }
  | { type: 'barrier'; barrier: Barrier }
  | { type: 'light'; light: Light }
  | { type: 'removeFeature'; id: string }
  | { type: 'door'; id: string }
  | { type: 'tokenLight'; pieceId: string }
  | { type: 'senses'; pieceId: string; senses: Senses }
  | { type: 'fog'; mode: 'reveal' | 'conceal' | 'reset' | 'clear'; points: Point[]; radius: number }
  | { type: 'importMap'; name: string; grid: Grid; environment: Environment; backgroundId: string }
export type Identity = {
  id: string
  name: string
  channelId: string
  instanceId?: string
  gmOnly?: boolean
  mobile: boolean
  owner?: boolean
  expiresAt?: number
}
export type Member = { id: string; name: string; color: string; gm: boolean }
export type Grid = {
  kind: 'off' | 'square' | 'hex-flat' | 'hex-pointy'
  size: number
  offsetX: number
  offsetY: number
  color: string
  opacity: number
}
export type Asset = {
  id: string
  name: string
  kind: 'token' | 'art' | 'background'
  width: number
  height: number
  bytes: number
  mime: string
  ownerId: string | null // null means collectively controlled by GMs
  color: string
  unusedSince: number | null
}
export type Piece = Point & {
  id: string
  assetId: string
  ownerId: string | null
  size: number // diameter in cells, or width in board pixels for art
  aspect: number // width / height of this placement
  rotation?: number // degrees clockwise around the center, defaults to zero
  senses?: Senses
  kind: 'token' | 'art'
  color: string
}
export type Stroke = { id: string; authorId: string; color: string; width: number; points: Point[] }
export type Scene = {
  id: string
  name: string
  width: number
  height: number
  grid: Grid
  backgroundId: string | null
  pieces: Piece[]
  strokes: Stroke[]
  environment?: Environment
  fog?: Fog
  optics?: Optics
}
export type TableState = {
  version: 1
  revision: number
  activeId: string
  lastPlay: number
  gmVacatedAt?: number
  members: Member[]
  scenes: Scene[]
  assets: Asset[]
}
export type Snapshot = {
  revision: number
  activeId: string
  lastPlay: number
  me: Member
  mobile: boolean
  gmOnly: boolean
  members: Member[]
  online: string[]
  scenes: Pick<Scene, 'id' | 'name'>[]
  scene: Scene
  assets: Asset[]
  usedBytes: number
  usage?: Record<string, string[]> // only sent to a desktop GM for removal confirmations
}
export type Command =
  | MapCommand
  | { type: 'claim' | 'stepDown' | 'reset' | 'undo' | 'clearDrawings' }
  | { type: 'appoint'; userId: string }
  | { type: 'createScene' | 'renameScene'; name: string }
  | { type: 'reveal' | 'deleteScene' }
  | { type: 'configure'; width: number; height: number; grid: Grid; backgroundId: string | null }
  | { type: 'place'; assetId: string; position: Point }
  | { type: 'duplicate' | 'deletePiece'; pieceId: string }
  | { type: 'rotate'; pieceId: string; rotation: number }
  | { type: 'setDimension'; pieceId: string; axis: 'width' | 'height'; value: number }
  | { type: 'resize'; pieceId: string; size: number; height?: number; position?: Point }
  | { type: 'move'; pieceId: string; position: Point }
  | { type: 'moveGroup'; pieceIds: string[]; delta: Point }
  | { type: 'deleteAsset'; assetId: string }
  | { type: 'draw'; points: Point[]; width: number; color: string }
  | { type: 'erase'; strokeId: string }
export type Preview =
  | { type: 'pointer'; position: Point | null }
  | { type: 'ping'; position: Point }
  | { type: 'drag'; pieceId: string; position: Point; start?: boolean }
  | { type: 'cancelDrag'; pieceId: string }
  | { type: 'drawing'; points: Point[]; width: number; color: string }
export type ClientMessage =
  | { type: 'command'; id: string; sceneId: string; revision: number; command: Command }
  | { type: 'preview'; sceneId: string; event: Preview }
  | { type: 'view'; sceneId?: string }
export type ServerMessage =
  | { type: 'snapshot'; data: Snapshot }
  | { type: 'gmRevoked' }
  | { type: 'preview'; userId: string; sceneId: string; event: Preview }
  | { type: 'error'; error: string; id?: string }
  | { type: 'ack'; id: string }
