using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEditor;

// Re-runnable: pushes the scene's Volume profile and lighting toward a cold, foggy winter mood
// (closer to the web client's Bloom/Vignette + #eaf2fb light, plus fog it didn't have).
public static class HealingVillageAtmosphere
{
    [MenuItem("Healing Village/Apply Winter Atmosphere")]
    public static void Apply()
    {
        var volume = Object.FindFirstObjectByType<Volume>();
        if (volume == null || volume.profile == null)
        {
            Debug.LogError("No Volume with a profile found in the scene.");
            return;
        }
        var profile = volume.profile;

        var bloom = GetOrAdd<Bloom>(profile);
        bloom.active = true;
        bloom.threshold.overrideState = true; bloom.threshold.value = 0.9f;
        bloom.intensity.overrideState = true; bloom.intensity.value = 0.5f;

        var vignette = GetOrAdd<Vignette>(profile);
        vignette.active = true;
        vignette.intensity.overrideState = true; vignette.intensity.value = 0.35f;
        vignette.smoothness.overrideState = true; vignette.smoothness.value = 0.6f;

        var color = GetOrAdd<ColorAdjustments>(profile);
        color.active = true;
        color.postExposure.overrideState = true; color.postExposure.value = 0.1f;
        color.colorFilter.overrideState = true; color.colorFilter.value = new Color(0.86f, 0.92f, 1f);
        color.saturation.overrideState = true; color.saturation.value = -15f;

        RenderSettings.fog = true;
        RenderSettings.fogMode = FogMode.ExponentialSquared;
        RenderSettings.fogColor = new Color(0.86f, 0.90f, 0.95f);
        RenderSettings.fogDensity = 0.0025f;

        RenderSettings.ambientMode = AmbientMode.Flat;
        RenderSettings.ambientLight = new Color(0.86f, 0.91f, 0.96f);

        var light = Object.FindFirstObjectByType<Light>();
        if (light != null && light.type == LightType.Directional)
        {
            light.color = new Color(0.92f, 0.95f, 0.99f);
            light.intensity = 1.3f;
        }

        EditorUtility.SetDirty(profile);
        Debug.Log("Winter atmosphere applied (fog, bloom, vignette, cool color grading).");
    }

    static T GetOrAdd<T>(VolumeProfile profile) where T : VolumeComponent
    {
        if (!profile.TryGet<T>(out var comp))
            comp = profile.Add<T>(true);
        return comp;
    }
}
