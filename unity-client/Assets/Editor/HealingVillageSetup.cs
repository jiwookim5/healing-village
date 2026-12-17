using UnityEngine;
using UnityEditor;
using UnityEditor.SceneManagement;

// One-shot scene setup, re-runnable: builds (or rebuilds) the world from the imported glb
// models. Positions mirror the web client's Scene.jsx (SHELTER_POS).
public static class HealingVillageSetup
{
    const string ModelsDir = "Assets/Models/";
    public static readonly Vector3 ShelterPos = new Vector3(80, 0, 10);

    [MenuItem("Healing Village/Setup Winter World")]
    public static void SetupScene()
    {
        var old = GameObject.Find("HealingVillageWorld");
        if (old != null) Object.DestroyImmediate(old);

        var root = new GameObject("HealingVillageWorld");

        var terrainAsset = AssetDatabase.LoadAssetAtPath<GameObject>(ModelsDir + "terrain.glb");
        if (terrainAsset == null)
        {
            Debug.LogError("terrain.glb not found at " + ModelsDir + " — did the import finish?");
            return;
        }

        var terrain = (GameObject)Object.Instantiate(terrainAsset, root.transform);
        terrain.name = "Terrain";
        AddMeshColliders(terrain);
        // Decorative props (plaza etc.) must never be mistaken for ground by GroundUtil's
        // raycast, so only the terrain sits on this layer.
        int groundLayer = EnsureGroundLayer();
        SetLayerRecursively(terrain, groundLayer);

        var shelterAsset = AssetDatabase.LoadAssetAtPath<GameObject>(ModelsDir + "shelter.glb");
        if (shelterAsset != null)
        {
            var shelter = (GameObject)Object.Instantiate(shelterAsset, root.transform);
            shelter.name = "Shelter";
            PlaceOnGround(shelter, ShelterPos.x, ShelterPos.z);
        }

        GameObject player = null;
        var characterAsset = AssetDatabase.LoadAssetAtPath<GameObject>(ModelsDir + "character.glb");
        if (characterAsset != null)
        {
            player = (GameObject)Object.Instantiate(characterAsset, root.transform);
            player.name = "Player";
            PlaceOnGround(player, ShelterPos.x, ShelterPos.z - 5);
            if (player.GetComponent<PlayerMovement>() == null)
                player.AddComponent<PlayerMovement>();
        }

        var cam = Camera.main;
        if (cam != null && player != null)
        {
            var rig = cam.GetComponent<FollowCamera>();
            if (rig == null) rig = cam.gameObject.AddComponent<FollowCamera>();
            rig.target = player.transform;
        }

        EditorSceneManager.MarkSceneDirty(EditorSceneManager.GetActiveScene());
        Debug.Log("Healing Village winter world set up: terrain + shelter + player. Run 'Build Plaza' next for the plaza.");
    }

    static void AddMeshColliders(GameObject go)
    {
        foreach (var mf in go.GetComponentsInChildren<MeshFilter>())
        {
            if (mf.GetComponent<MeshCollider>() == null)
            {
                var mc = mf.gameObject.AddComponent<MeshCollider>();
                mc.sharedMesh = mf.sharedMesh;
            }
        }
    }

    public static void PlaceOnGround(GameObject go, float x, float z)
    {
        float y = GroundUtil.RaycastGroundHeight(x, z);
        go.transform.position = new Vector3(x, y, z);
    }

    public static void SetLayerRecursively(GameObject go, int layer)
    {
        go.layer = layer;
        foreach (Transform child in go.transform)
            SetLayerRecursively(child.gameObject, layer);
    }

    // Unity has no API to add a named layer other than editing TagManager.asset directly.
    public static int EnsureGroundLayer()
    {
        const string layerName = "Ground";
        int existing = LayerMask.NameToLayer(layerName);
        if (existing != -1) return existing;

        var assets = AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/TagManager.asset");
        if (assets.Length == 0) return 0;
        var tagManager = new SerializedObject(assets[0]);
        var layersProp = tagManager.FindProperty("layers");
        for (int i = 8; i < layersProp.arraySize; i++)
        {
            var sp = layersProp.GetArrayElementAtIndex(i);
            if (string.IsNullOrEmpty(sp.stringValue))
            {
                sp.stringValue = layerName;
                tagManager.ApplyModifiedProperties();
                return i;
            }
        }
        Debug.LogWarning("No free layer slot for 'Ground' — ground raycasts will fall back to all layers.");
        return 0;
    }
}
