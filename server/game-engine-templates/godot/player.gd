extends CharacterBody2D

@export_range(80.0, 400.0, 5.0) var speed := 220.0


func _physics_process(_delta: float) -> void:
	velocity = Input.get_vector(&"move_left", &"move_right", &"move_up", &"move_down") * speed
	move_and_slide()
