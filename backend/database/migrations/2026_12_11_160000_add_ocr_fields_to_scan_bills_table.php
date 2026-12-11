<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('scan_bills', function (Blueprint $table): void {
            $table->string('ocr_status', 24)->default('pending')->after('status');
            $table->string('ocr_provider', 40)->nullable()->after('ocr_status');
            $table->decimal('ocr_confidence', 5, 2)->nullable()->after('ocr_provider');
            $table->json('extracted_data')->nullable()->after('ocr_confidence');
            $table->string('ocr_error', 500)->nullable()->after('extracted_data');
            $table->timestamp('extracted_at')->nullable()->after('ocr_error');
        });
    }

    public function down(): void
    {
        Schema::table('scan_bills', function (Blueprint $table): void {
            $table->dropColumn([
                'ocr_status',
                'ocr_provider',
                'ocr_confidence',
                'extracted_data',
                'ocr_error',
                'extracted_at',
            ]);
        });
    }
};
