extends Node2D

const UNLOCKED_COLOR := Color(0.224, 0.776, 0.839)

@onready var player: CharacterBody2D = $Player
@onready var parts: Node2D = $Parts
@onready var exit_area: Area2D = $Exit
@onready var exit_marker: Polygon2D = $Exit/Marker
@onready var exit_label: Label = $Exit/Label
@onready var counter: Label = $HUD/PartCounter
@onready var win_panel: Control = $HUD/WinPanel

var collected := 0
var required := 0
var won := false


func _ready() -> void:
	for child in parts.get_children():
		if child is Area2D:
			required += 1
			child.body_entered.connect(_collect_part.bind(child))
	exit_area.body_entered.connect(_enter_exit)
	_update_objective()


func _unhandled_input(event: InputEvent) -> void:
	if event.is_action_pressed(&"restart"):
		get_viewport().set_input_as_handled()
		get_tree().reload_current_scene()


func _collect_part(body: Node2D, part: Area2D) -> void:
	if body != player or part.is_queued_for_deletion() or won:
		return
	part.hide()
	part.queue_free()
	collected += 1
	_update_objective()
	if exit_area.overlaps_body(player):
		_enter_exit(player)


func _update_objective() -> void:
	counter.text = "PARTS   %d / %d" % [collected, required]
	if collected == required:
		exit_marker.color = UNLOCKED_COLOR
		exit_label.text = "EXIT OPEN"


func _enter_exit(body: Node2D) -> void:
	if body != player or collected != required or won:
		return
	won = true
	player.set_physics_process(false)
	win_panel.show()
