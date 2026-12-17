using UnityEngine;
using UnityEngine.InputSystem;

// WASD relative to the camera's facing direction, snapped to terrain height each frame.
// Mirrors the web client's Me component in Shared.jsx.
public class PlayerMovement : MonoBehaviour
{
    public float speed = 4f;
    Transform cam;

    void Start()
    {
        cam = Camera.main.transform;
    }

    void Update()
    {
        var kb = Keyboard.current;
        if (kb != null)
        {
            float x = (kb.dKey.isPressed ? 1 : 0) - (kb.aKey.isPressed ? 1 : 0);
            float z = (kb.wKey.isPressed ? 1 : 0) - (kb.sKey.isPressed ? 1 : 0);
            if (Mathf.Abs(x) > 0.01f || Mathf.Abs(z) > 0.01f)
            {
                Vector3 fwd = cam.forward; fwd.y = 0; fwd.Normalize();
                Vector3 right = cam.right; right.y = 0; right.Normalize();
                Vector3 dir = (fwd * z + right * x).normalized;
                transform.position += dir * speed * Time.deltaTime;
                transform.rotation = Quaternion.LookRotation(dir);
            }
        }

        var p = transform.position;
        p.y = GroundUtil.RaycastGroundHeight(p.x, p.z);
        transform.position = p;
    }
}
