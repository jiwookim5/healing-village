using UnityEngine;
using UnityEngine.InputSystem;

// Third-person follow: hold the right mouse button and drag to orbit around the target.
public class FollowCamera : MonoBehaviour
{
    public Transform target;
    public float distance = 8f;
    public float height = 6f;
    public float rotateSpeed = 0.2f;
    float yaw = 0f;

    void LateUpdate()
    {
        if (target == null) return;

        var mouse = Mouse.current;
        if (mouse != null && mouse.rightButton.isPressed)
        {
            yaw += mouse.delta.ReadValue().x * rotateSpeed;
        }

        Quaternion rot = Quaternion.Euler(0, yaw, 0);
        Vector3 offset = rot * new Vector3(0, height, -distance);
        transform.position = target.position + offset;
        transform.LookAt(target.position + Vector3.up * 1f);
    }
}
