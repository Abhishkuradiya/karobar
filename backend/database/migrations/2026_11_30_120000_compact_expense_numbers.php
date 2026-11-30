<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::table('expenses')->select('id')->orderBy('id')->eachById(function (object $expense): void {
            DB::table('expenses')->where('id', $expense->id)->update([
                'expense_number' => 'EXP'.str_pad((string) $expense->id, 4, '0', STR_PAD_LEFT),
            ]);
        });
    }

    public function down(): void
    {
        // Previous date-based numbers cannot be reconstructed reliably from the
        // compact identifier alone, so this format change is intentionally one-way.
    }
};
