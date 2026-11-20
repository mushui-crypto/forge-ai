export const gameEngines = [
  { id: 'godot', name: 'Godot', target: 'web', targetLabel: 'Web', projectFile: 'project.godot' },
  { id: 'phaser', name: 'Phaser', target: 'web', targetLabel: 'Web', projectFile: 'package.json' },
  { id: 'cocos', name: 'Cocos Creator', target: 'wechatgame', targetLabel: '微信小游戏', projectFile: 'package.json' },
] as const

export type GameEngine = (typeof gameEngines)[number]
export type GameEngineId = GameEngine['id']

export function findGameEngine(id: string): GameEngine | undefined {
  return gameEngines.find(engine => engine.id === id)
}
