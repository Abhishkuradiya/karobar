<?php

namespace Tests\Feature;

use App\Models\AiAccountantSetting;
use App\Models\Business;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class AiAccountantValidationTest extends TestCase
{
    use RefreshDatabase;

    public function test_ai_settings_endpoint_returns_all_settings_in_local_environment(): void
    {
        app()->instance('env', 'local');

        $user = User::factory()->create([
            'username' => 'ai-settings-owner',
            'email' => 'ai-settings-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'AI settings business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'local-test-api-key',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'claude-quantum-lite-1',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        $this->getJson('/api/ai-accountant/settings')
            ->assertOk()
            ->assertJsonPath('configured', true)
            ->assertJsonPath('data.0.api_key', 'local-test-api-key')
            ->assertJsonPath('data.0.provider', 'omegaplus');
    }

    public function test_ai_settings_endpoint_does_not_return_settings_outside_local_environment(): void
    {
        app()->instance('env', 'production');

        $user = User::factory()->create([
            'username' => 'ai-settings-production-owner',
            'email' => 'ai-settings-production-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'AI settings business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        AiAccountantSetting::create([
            'provider' => 'omegaplus',
            'api_key' => 'production-secret',
            'base_url' => 'https://api.omegaplusapi.com',
            'model' => 'claude-quantum-lite-1',
            'temperature' => 0.7,
            'max_tokens' => 2048,
        ]);

        $this->getJson('/api/ai-accountant/settings')
            ->assertOk()
            ->assertJsonPath('configured', true)
            ->assertJsonPath('data', null)
            ->assertJsonMissing(['production-secret']);
    }

    public function test_ai_confirmation_requires_a_supported_operation_and_update_id(): void
    {
        $user = User::factory()->create([
            'username' => 'ai-validation-owner',
            'email' => 'ai-validation-owner@example.test',
        ]);
        $business = $user->businesses()->create([
            'name' => 'AI validation business',
            'gst_registration_type' => 'not_registered',
            'business_type' => 'retail_shop',
            'language' => 'en',
        ]);
        $user->forceFill(['active_business_id' => $business->id])->save();
        Sanctum::actingAs($user);

        $this->postJson('/api/ai-accountant/confirm', [
            'action' => [
                'type' => 'sale',
                'operation' => 'delete',
                'payload' => [],
            ],
        ])->assertUnprocessable()->assertJsonValidationErrors('action.operation');

        $this->postJson('/api/ai-accountant/confirm', [
            'action' => [
                'type' => 'sale',
                'operation' => 'update',
                'payload' => [],
            ],
        ])->assertUnprocessable()->assertJsonValidationErrors('action.id');
    }
}
