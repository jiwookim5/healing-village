using UnityEngine;

public static class GroundUtil
{
    // Restricted to the "Ground" layer (set on the terrain by HealingVillageSetup) so that
    // decorative plaza props never get hit by this raycast and used as a floor by mistake.
    public static float RaycastGroundHeight(float x, float z)
    {
        int layer = LayerMask.NameToLayer("Ground");
        int mask = layer >= 0 ? (1 << layer) : ~0;
        if (Physics.Raycast(new Vector3(x, 1000f, z), Vector3.down, out var hit, 5000f, mask))
            return hit.point.y;
        return 0f;
    }
}
