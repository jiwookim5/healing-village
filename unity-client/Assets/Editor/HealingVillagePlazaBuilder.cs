using UnityEngine;
using UnityEditor;
using UnityEditor.SceneManagement;

// Places the textured winter plaza (cottage, well, noticeboard, bench, fence — built and
// textured in Blender, exported as village_plaza.glb) near the shelter. Replaces the earlier
// primitives-only version and the japanese-town landmark before that.
public static class HealingVillagePlazaBuilder
{
    const string ModelsDir = "Assets/Models/";
    static readonly Vector3 PlazaPos = HealingVillageSetup.ShelterPos + new Vector3(-10, 0, 8);

    [MenuItem("Healing Village/Build Plaza (Textured)")]
    public static void Build()
    {
        var world = GameObject.Find("HealingVillageWorld");
        if (world == null)
        {
            Debug.LogError("HealingVillageWorld not found — run 'Setup Winter World' first.");
            return;
        }

        var old = world.transform.Find("Plaza");
        if (old != null) Object.DestroyImmediate(old.gameObject);
        var oldTown = world.transform.Find("Town");
        if (oldTown != null) Object.DestroyImmediate(oldTown.gameObject);

        var asset = AssetDatabase.LoadAssetAtPath<GameObject>(ModelsDir + "village_plaza.glb");
        if (asset == null)
        {
            Debug.LogError("village_plaza.glb not found at " + ModelsDir + " — did the import finish?");
            return;
        }

        var plaza = (GameObject)Object.Instantiate(asset, world.transform);
        plaza.name = "Plaza";
        HealingVillageSetup.PlaceOnGround(plaza, PlazaPos.x, PlazaPos.z);

        EditorSceneManager.MarkSceneDirty(EditorSceneManager.GetActiveScene());
        Debug.Log("Textured winter plaza placed near the shelter.");
    }
}
